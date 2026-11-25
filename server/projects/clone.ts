import { spawn } from 'node:child_process'
import { lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { CloneFailureReason, CloneProgress } from '../../shared/types/project'

/** A clone request the API turns into a 4xx (or 502 when git itself fails). */
export class CloneError extends Error {
  constructor(message: string, public status = 400, public reason?: CloneFailureReason) {
    super(message)
  }
}

export interface RemoteRepo {
  /** The URL as given (trimmed); passed to git after `--`. */
  url: string
  host: string
  /** `owner/repo` (more segments on GitLab-style hosts), without `.git`. */
  path: string
  name: string
}

export interface GitRunOptions {
  cwd?: string
  signal?: AbortSignal
  /** Each stderr line (git redraws progress with `\r`; those count as lines). */
  onStderrLine?: (line: string) => void
}

/** Runs `git <args>` and resolves with stdout; rejects with `stderr` attached on a non-zero exit. */
export type GitRunner = (args: string[], options?: GitRunOptions) => Promise<string>

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/
const SCP = /^([A-Za-z0-9][A-Za-z0-9._-]*)@([^:/\s]+):(.+)$/

function repoPath(raw: string) {
  const path = raw.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '')
  const parts = path.split('/')
  if (parts.length < 2 || !parts.every(p => SEGMENT.test(p) && p !== '..' && !p.endsWith('.'))) {
    throw new CloneError('The URL must point at a repository (host/owner/repo)')
  }
  return { path, name: parts.at(-1)! }
}

/**
 * Accepts `https://host/owner/repo(.git)`, `ssh://user@host[:port]/owner/repo(.git)` and
 * `user@host:owner/repo(.git)`. Everything else is refused: local paths and `file://` (they would
 * read the machine's own files), plain http/git (unauthenticated), `ext::` transports, and URLs
 * carrying credentials (git would store them in `.git/config`; use a credential helper or SSH key).
 */
export function parseRemoteUrl(input: string): RemoteRepo {
  const url = input.trim()
  if (!url || url.startsWith('-') || /\s/.test(url)) throw new CloneError('Enter an https or SSH repository URL')

  const scp = SCP.exec(url)
  if (scp && !url.includes('://')) {
    const host = scp[2]!
    if (!HOST.test(host)) throw new CloneError('Invalid host')
    return { url, host: host.toLowerCase(), ...repoPath(scp[3]!) }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new CloneError('Enter an https or SSH repository URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') {
    throw new CloneError('Only https:// and SSH repository URLs can be cloned')
  }
  if (parsed.protocol === 'https:' && (parsed.username || parsed.password)) {
    throw new CloneError('Remove the credentials from the URL; git would store them in the clone. Use a credential helper or an SSH key.')
  }
  if (parsed.password) throw new CloneError('Remove the password from the URL')
  if (parsed.search || parsed.hash) throw new CloneError('The URL must not have a query or fragment')
  if (!HOST.test(parsed.hostname)) throw new CloneError('Invalid host')
  // URL() resolves "a/../b"; check the path as written
  const rawPath = url.slice(url.indexOf(parsed.host) + parsed.host.length)
  if (rawPath.split('/').includes('..')) throw new CloneError('The URL must point at a repository (host/owner/repo)')
  return { url, host: parsed.hostname.toLowerCase(), ...repoPath(parsed.pathname) }
}

/** `<root>/<host>/<owner>/<repo>`: one folder per remote, so same-named repos never collide. */
export function cloneDestination(root: string, remote: RemoteRepo) {
  return join(root, remote.host, ...remote.path.split('/'))
}

/**
 * Environment for git: never wait for a password prompt (a private repo needs a credential helper
 * or an SSH key), print progress at once, English messages for `classifyGitFailure`, and SSH that
 * trusts a host seen for the first time but still refuses a host whose key changed. A user's own
 * `GIT_SSH_COMMAND` is kept, with the same options appended when it runs ssh (ssh keeps the first
 * value of an option, so the user's explicit choices still win).
 */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const own = env.GIT_SSH_COMMAND?.trim()
  const runsSsh = !!own && /^(?:\S*\/)?ssh$/.test(own.split(/\s+/)[0]!)
  const sshCommand = !own ? SSH_DEFAULT : runsSsh ? `${own} ${SSH_NO_PROMPT}` : own
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_PROGRESS_DELAY: '0',
    LC_ALL: 'C',
    LANGUAGE: 'C',
    // ssh may otherwise ask through an askpass program even without a terminal
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_SSH_COMMAND: sshCommand
  }
}

const SSH_NO_PROMPT = '-o BatchMode=yes -o StrictHostKeyChecking=accept-new'
const SSH_DEFAULT = `ssh ${SSH_NO_PROMPT}`

const MAX_OUTPUT = 4 * 1024 * 1024

export const defaultGitRunner: GitRunner = (args, { cwd, signal, onStderrLine } = {}) => new Promise((resolve, reject) => {
  const child = spawn('git', args, { cwd, env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'], signal })
  let stdout = ''
  let stderr = ''
  let partial = ''
  child.stdout.on('data', (chunk) => {
    if (stdout.length < MAX_OUTPUT) stdout += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    const text = String(chunk)
    stderr = (stderr + text).slice(-20_000)
    const lines = (partial + text).split(/\r\n|\r|\n/)
    partial = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) onStderrLine?.(line)
  })
  child.on('error', error => reject(Object.assign(error, { stderr })))
  child.on('close', (code) => {
    if (code === 0) resolve(stdout)
    else reject(Object.assign(new Error(`git exited with code ${code}`), { stderr }))
  })
})

const sameRemote = (a: string, b: string) => a.trim().replace(/\.git$/, '').replace(/\/+$/, '') === b.trim().replace(/\.git$/, '').replace(/\/+$/, '')

function gitMessage(error: unknown) {
  const stderr = (error as { stderr?: string }).stderr?.trim()
  const lines = (stderr || (error as Error).message || 'git clone failed').split('\n').filter(l => l.trim())
  return lines.slice(-3).join(' ').slice(0, 500)
}

const STAGES: Array<[RegExp, CloneProgress['stage']]> = [
  [/^(?:remote: )?(?:Enumerating|Counting|Compressing) objects/, 'counting'],
  [/^Receiving objects/, 'receiving'],
  [/^Resolving deltas/, 'resolving'],
  [/^(?:Updating files|Checking out files|Filtering content)/, 'checkout']
]

/** A git clone progress line as a stage (`Cloning into …` → connecting); undefined for other output. */
export function parseCloneProgress(line: string): CloneProgress | undefined {
  const text = line.trim()
  if (/^Cloning into /.test(text)) return { stage: 'connecting' }
  const stage = STAGES.find(([re]) => re.test(text))?.[1]
  if (!stage) return undefined
  const m = /:\s*(\d{1,3})%\s*\(([^)]*)\)(?:,\s*(.*?))?(?:,\s*done\.)?$/.exec(text)
  if (!m) return { stage }
  const rest = m[3] && m[3] !== 'done.' ? `, ${m[3]}` : ''
  return { stage, percent: Number(m[1]), detail: `${m[2]}${rest}` }
}

const FAILURES: Array<[RegExp, Exclude<CloneFailureReason, 'cancelled' | 'exists'>, string]> = [
  [/authentication failed|could not read username|could not read password|permission denied \(publickey|terminal prompts disabled/i, 'auth',
    'Authentication failed. Private repositories need a git credential helper (https) or an SSH key with access to the repository.'],
  [/host key verification failed|remote host identification has changed/i, 'host-key',
    'The SSH host key could not be verified: it changed since this machine last connected. Check ~/.ssh/known_hosts before trusting it.'],
  [/repository not found|does not appear to be a git repository|not found$/im, 'not-found',
    'Repository not found, or you do not have access to it.'],
  [/could not resolve host|connection timed out|connection refused|network is unreachable|failed to connect/i, 'network',
    'Could not reach the host. Check the URL and your connection.']
]

/** A plain explanation of a common git failure, or undefined (then git's own last lines are shown). */
export function classifyGitFailure(stderr: string): { reason: CloneFailureReason, message: string } | undefined {
  const hit = FAILURES.find(([re]) => re.test(stderr))
  return hit && { reason: hit[1], message: hit[2] }
}

export interface CloneOptions {
  run?: GitRunner
  signal?: AbortSignal
  onProgress?: (progress: CloneProgress) => void
}

/**
 * Clones `remote` into `dest`. An existing folder is reused only when it is a clone of the same
 * remote; anything else there is refused. A failed clone leaves nothing behind.
 */
export async function cloneRepo(remote: RemoteRepo, dest: string, { run = defaultGitRunner, signal, onProgress }: CloneOptions = {}) {
  const existing = await lstat(dest).catch(() => undefined)
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw new CloneError(`${dest} exists and is not a folder`, 409)
    const isRepo = await lstat(join(dest, '.git')).then(() => true, () => false)
    if (isRepo) {
      const origin = await run(['-C', dest, 'remote', 'get-url', 'origin']).catch(() => '')
      if (sameRemote(origin, remote.url)) return { dest, reused: true }
      throw new CloneError(`${dest} is a clone of another remote`, 409, 'exists')
    }
    if ((await readdir(dest)).length) throw new CloneError(`${dest} already exists and is not empty`, 409, 'exists')
  }

  await mkdir(dirname(dest), { recursive: true })
  onProgress?.({ stage: 'connecting' })
  try {
    await run([
      '-c', 'protocol.allow=never',
      '-c', 'protocol.https.allow=always',
      '-c', 'protocol.ssh.allow=always',
      // Blobless: full history, file contents fetched when first read
      'clone', '--progress', '--filter=blob:none', '--no-recurse-submodules',
      '--', remote.url, dest
    ], {
      signal,
      onStderrLine: (line) => {
        const progress = parseCloneProgress(line)
        if (progress && progress.stage !== 'connecting') onProgress?.(progress)
      }
    })
  } catch (error) {
    await rm(dest, { recursive: true, force: true })
    if (signal?.aborted) throw new CloneError('Clone cancelled', 499, 'cancelled')
    const stderr = (error as { stderr?: string }).stderr ?? ''
    const known = classifyGitFailure(stderr)
    throw new CloneError(known?.message ?? `git clone failed: ${gitMessage(error)}`, 502, known?.reason)
  }
  return { dest, reused: false }
}
