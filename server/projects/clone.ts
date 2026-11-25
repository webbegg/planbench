import { execFile } from 'node:child_process'
import { lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** A clone request the API turns into a 4xx (or 502 when git itself fails). */
export class CloneError extends Error {
  constructor(message: string, public status = 400) {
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

/** Runs `git <args>` and resolves with stdout; rejects with stderr on a non-zero exit. */
export type GitRunner = (args: string[], options?: { cwd?: string }) => Promise<string>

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
    return { url, host, ...repoPath(scp[3]!) }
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
  return { url, host: parsed.hostname, ...repoPath(parsed.pathname) }
}

/** `<root>/<host>/<owner>/<repo>`: one folder per remote, so same-named repos never collide. */
export function cloneDestination(root: string, remote: RemoteRepo) {
  return join(root, remote.host, ...remote.path.split('/'))
}

export const defaultGitRunner: GitRunner = (args, options = {}) => new Promise((resolve, reject) => {
  execFile('git', args, {
    cwd: options.cwd,
    timeout: 10 * 60_000,
    maxBuffer: 4 * 1024 * 1024,
    // Never wait for a password prompt: a private repo needs a credential helper or an SSH key
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' }
  }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stderr: String(stderr) }))
    else resolve(String(stdout))
  })
})

const sameRemote = (a: string, b: string) => a.trim().replace(/\.git$/, '').replace(/\/+$/, '') === b.trim().replace(/\.git$/, '').replace(/\/+$/, '')

function gitMessage(error: unknown) {
  const stderr = (error as { stderr?: string }).stderr?.trim()
  const lines = (stderr || (error as Error).message || 'git clone failed').split('\n').filter(l => l.trim())
  return lines.slice(-3).join(' ').slice(0, 500)
}

/**
 * Clones `remote` into `dest`. An existing folder is reused only when it is a clone of the same
 * remote; anything else there is refused. A failed clone leaves nothing behind.
 */
export async function cloneRepo(remote: RemoteRepo, dest: string, { run = defaultGitRunner }: { run?: GitRunner } = {}) {
  const existing = await lstat(dest).catch(() => undefined)
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw new CloneError(`${dest} exists and is not a folder`, 409)
    const isRepo = await lstat(join(dest, '.git')).then(() => true, () => false)
    if (isRepo) {
      const origin = await run(['-C', dest, 'remote', 'get-url', 'origin']).catch(() => '')
      if (sameRemote(origin, remote.url)) return { dest, reused: true }
      throw new CloneError(`${dest} is a clone of another remote`, 409)
    }
    if ((await readdir(dest)).length) throw new CloneError(`${dest} already exists and is not empty`, 409)
  }

  await mkdir(dirname(dest), { recursive: true })
  try {
    await run([
      '-c', 'protocol.allow=never',
      '-c', 'protocol.https.allow=always',
      '-c', 'protocol.ssh.allow=always',
      'clone', '--no-recurse-submodules',
      '--', remote.url, dest
    ])
  } catch (error) {
    await rm(dest, { recursive: true, force: true })
    throw new CloneError(`git clone failed: ${gitMessage(error)}`, 502)
  }
  return { dest, reused: false }
}
