import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { classifyGitFailure, CloneError, cloneDestination, cloneRepo, gitEnv, parseCloneProgress, parseRemoteUrl, type GitRunner } from '../../server/projects/clone'
import { normalizeRemoteInput } from '../../shared/utils/remote-url'

describe('normalizeRemoteInput', () => {
  it('turns owner/repo shorthand and repository page URLs into clone URLs', () => {
    expect(normalizeRemoteInput('acme/shop')).toBe('https://github.com/acme/shop.git')
    expect(normalizeRemoteInput(' https://github.com/acme/shop/tree/main/src ')).toBe('https://github.com/acme/shop.git')
    expect(normalizeRemoteInput('https://github.com/acme/shop/')).toBe('https://github.com/acme/shop.git')
    expect(normalizeRemoteInput('https://github.com/acme/shop?tab=readme')).toBe('https://github.com/acme/shop.git')
    expect(normalizeRemoteInput('https://gitlab.com/group/sub/api/-/tree/main')).toBe('https://gitlab.com/group/sub/api.git')
    expect(normalizeRemoteInput('https://codeberg.org/acme/shop/src/branch/main')).toBe('https://codeberg.org/acme/shop.git')
  })

  it('leaves anything else for the URL check', () => {
    for (const url of ['git@github.com:acme/shop.git', 'https://git.example.com/a/b', 'https://github.com/acme/shop.git', '/home/me/repo', 'file:///x', 'acme']) {
      expect(normalizeRemoteInput(url)).toBe(url)
    }
  })
})

describe('parseCloneProgress', () => {
  it('maps git progress lines to stages with percent and detail', () => {
    expect(parseCloneProgress('remote: Counting objects:  50% (5/10)')).toEqual({ stage: 'counting', percent: 50, detail: '5/10' })
    expect(parseCloneProgress('Receiving objects:  42% (420/1000), 1.20 MiB | 2.00 MiB/s')).toEqual({ stage: 'receiving', percent: 42, detail: '420/1000, 1.20 MiB | 2.00 MiB/s' })
    expect(parseCloneProgress('Resolving deltas: 100% (3/3), done.')).toMatchObject({ stage: 'resolving', percent: 100 })
    expect(parseCloneProgress('Updating files:  10% (1/10)')).toMatchObject({ stage: 'checkout', percent: 10 })
    expect(parseCloneProgress('Cloning into \'/x\'...')).toEqual({ stage: 'connecting' })
    expect(parseCloneProgress('warning: redirecting to https://x')).toBeUndefined()
  })
})

describe('classifyGitFailure', () => {
  it('explains the common failures without echoing git', () => {
    expect(classifyGitFailure('git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.')?.reason).toBe('auth')
    expect(classifyGitFailure('fatal: could not read Username for \'https://github.com\': terminal prompts disabled')?.reason).toBe('auth')
    expect(classifyGitFailure('Host key verification failed.')?.reason).toBe('host-key')
    expect(classifyGitFailure('remote: Repository not found.\nfatal: repository \'https://github.com/a/b/\' not found')?.reason).toBe('not-found')
    expect(classifyGitFailure('fatal: unable to access: Could not resolve host: github.com')?.reason).toBe('network')
    expect(classifyGitFailure('fatal: something else')).toBeUndefined()
  })
})

describe('gitEnv', () => {
  it('never prompts, prints progress at once, and trusts first-seen SSH hosts while refusing changed keys', () => {
    const env = gitEnv({})
    expect(env).toMatchObject({ GIT_TERMINAL_PROMPT: '0', GIT_PROGRESS_DELAY: '0', LC_ALL: 'C' })
    expect(env.GIT_SSH_COMMAND).toBe('ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new')
  })

  it('keeps a user GIT_SSH_COMMAND but still never prompts (advisory: clone hang)', () => {
    expect(gitEnv({ GIT_SSH_COMMAND: 'ssh -i k' }).GIT_SSH_COMMAND).toBe('ssh -i k -o BatchMode=yes -o StrictHostKeyChecking=accept-new')
    expect(gitEnv({ GIT_SSH_COMMAND: '/usr/bin/ssh -i k' }).GIT_SSH_COMMAND).toBe('/usr/bin/ssh -i k -o BatchMode=yes -o StrictHostKeyChecking=accept-new')
    // ssh uses the first value it sees, so the user's own choice still wins
    expect(gitEnv({ GIT_SSH_COMMAND: 'ssh -o StrictHostKeyChecking=yes' }).GIT_SSH_COMMAND).toBe('ssh -o StrictHostKeyChecking=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new')
    // Not ssh (a wrapper script): left alone, it may not understand -o
    expect(gitEnv({ GIT_SSH_COMMAND: 'my-ssh-wrapper' }).GIT_SSH_COMMAND).toBe('my-ssh-wrapper')
    expect(gitEnv({}).SSH_ASKPASS_REQUIRE).toBe('never')
  })
})

describe('parseRemoteUrl', () => {
  it('accepts https, ssh and scp-style remotes and names them after the repo', () => {
    expect(parseRemoteUrl('https://github.com/acme/shop.git')).toEqual({ url: 'https://github.com/acme/shop.git', host: 'github.com', path: 'acme/shop', name: 'shop' })
    expect(parseRemoteUrl(' https://gitlab.example.com/group/sub/api ')).toMatchObject({ host: 'gitlab.example.com', path: 'group/sub/api', name: 'api' })
    expect(parseRemoteUrl('ssh://git@github.com:2222/acme/shop.git')).toMatchObject({ host: 'github.com', path: 'acme/shop', name: 'shop' })
    expect(parseRemoteUrl('git@github.com:acme/shop.git')).toMatchObject({ url: 'git@github.com:acme/shop.git', host: 'github.com', path: 'acme/shop', name: 'shop' })
    // Host names are case-insensitive, so they get one folder
    expect(parseRemoteUrl('git@GitHub.com:acme/shop.git')).toMatchObject({ host: 'github.com' })
  })

  it('rejects local paths, other transports, credentials and option-like input', () => {
    for (const url of [
      '/home/me/repo', 'file:///home/me/repo', 'ext::sh -c touch% /tmp/x', 'http://github.com/a/b', 'git://github.com/a/b',
      'https://user:secret@github.com/a/b', 'https://token@github.com/a/b', '-uhttps://github.com/a/b', '--upload-pack=x',
      'https://github.com/', 'https://github.com/a/../b', 'git@github.com:../etc', 'https://github.com/a/b?x=1', ''
    ]) {
      expect(() => parseRemoteUrl(url), url).toThrow(CloneError)
    }
  })
})

describe('cloneDestination', () => {
  it('is <root>/<host>/<path>, so equally named repos from different owners do not collide', () => {
    expect(cloneDestination('/r', parseRemoteUrl('https://github.com/acme/shop.git'))).toBe('/r/github.com/acme/shop')
  })
})

describe('cloneRepo', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'clone-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })
  const remote = parseRemoteUrl('https://github.com/acme/shop.git')

  it('runs git clone with transports locked down, no submodules and no prompts', async () => {
    const run = vi.fn<GitRunner>(async (args) => {
      await mkdir(args.at(-1)!, { recursive: true })
      return ''
    })
    const dest = join(root, 'github.com', 'acme', 'shop')
    expect(await cloneRepo(remote, dest, { run })).toEqual({ dest, reused: false })
    const args = run.mock.calls[0]![0]
    expect(args).toEqual(expect.arrayContaining(['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', 'clone', '--no-recurse-submodules']))
    // Blobless: full history, file contents fetched on demand
    expect(args).toEqual(expect.arrayContaining(['--progress', '--filter=blob:none']))
    expect(args.slice(-3)).toEqual(['--', remote.url, dest])
  })

  it('reports progress from git output', async () => {
    const run: GitRunner = async (args, options) => {
      await mkdir(args.at(-1)!, { recursive: true })
      options?.onStderrLine?.('Receiving objects:  42% (420/1000)')
      options?.onStderrLine?.('noise')
      return ''
    }
    const seen: unknown[] = []
    await cloneRepo(remote, join(root, 'p'), { run, onProgress: p => seen.push(p) })
    expect(seen).toEqual([{ stage: 'connecting' }, { stage: 'receiving', percent: 42, detail: '420/1000' }])
  })

  it('explains a failure and removes the partial clone when cancelled', async () => {
    const dest = join(root, 'c')
    const authFail: GitRunner = async () => {
      throw Object.assign(new Error('exit 128'), { stderr: 'Permission denied (publickey).' })
    }
    await expect(cloneRepo(remote, dest, { run: authFail })).rejects.toMatchObject({ status: 502, reason: 'auth', message: expect.stringMatching(/SSH key/) })

    const controller = new AbortController()
    const slow: GitRunner = async (args) => {
      await mkdir(args.at(-1)!, { recursive: true })
      controller.abort()
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    await expect(cloneRepo(remote, dest, { run: slow, signal: controller.signal })).rejects.toMatchObject({ reason: 'cancelled' })
    await expect(stat(dest)).rejects.toThrow()
  })

  it('removes a half-written clone when git fails', async () => {
    const dest = join(root, 'github.com', 'acme', 'shop')
    const run: GitRunner = async (args) => {
      await mkdir(args.at(-1)!, { recursive: true })
      await writeFile(join(args.at(-1)!, 'partial'), 'x')
      throw Object.assign(new Error('fatal: repository not found'), { stderr: 'fatal: repository not found' })
    }
    await expect(cloneRepo(remote, dest, { run })).rejects.toThrow(/repository not found/i)
    await expect(stat(dest)).rejects.toThrow()
  })

  it('reuses an existing clone of the same remote and refuses any other folder', async () => {
    const dest = join(root, 'github.com', 'acme', 'shop')
    await mkdir(join(dest, '.git'), { recursive: true })
    const same: GitRunner = async args => args.includes('get-url') ? `${remote.url}\n` : ''
    expect(await cloneRepo(remote, dest, { run: same })).toEqual({ dest, reused: true })
    const other: GitRunner = async args => args.includes('get-url') ? 'https://github.com/evil/shop.git\n' : ''
    await expect(cloneRepo(remote, dest, { run: other })).rejects.toMatchObject({ status: 409 })
    await rm(join(dest, '.git'), { recursive: true })
    await writeFile(join(dest, 'notes.txt'), 'x')
    await expect(cloneRepo(remote, dest, { run: same })).rejects.toMatchObject({ status: 409 })
  })
})
