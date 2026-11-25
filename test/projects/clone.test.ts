import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloneError, cloneDestination, cloneRepo, parseRemoteUrl, type GitRunner } from '../../server/projects/clone'

describe('parseRemoteUrl', () => {
  it('accepts https, ssh and scp-style remotes and names them after the repo', () => {
    expect(parseRemoteUrl('https://github.com/acme/shop.git')).toEqual({ url: 'https://github.com/acme/shop.git', host: 'github.com', path: 'acme/shop', name: 'shop' })
    expect(parseRemoteUrl(' https://gitlab.example.com/group/sub/api ')).toMatchObject({ host: 'gitlab.example.com', path: 'group/sub/api', name: 'api' })
    expect(parseRemoteUrl('ssh://git@github.com:2222/acme/shop.git')).toMatchObject({ host: 'github.com', path: 'acme/shop', name: 'shop' })
    expect(parseRemoteUrl('git@github.com:acme/shop.git')).toMatchObject({ url: 'git@github.com:acme/shop.git', host: 'github.com', path: 'acme/shop', name: 'shop' })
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
    expect(args.slice(-3)).toEqual(['--', remote.url, dest])
  })

  it('removes a half-written clone when git fails', async () => {
    const dest = join(root, 'github.com', 'acme', 'shop')
    const run: GitRunner = async (args) => {
      await mkdir(args.at(-1)!, { recursive: true })
      await writeFile(join(args.at(-1)!, 'partial'), 'x')
      throw Object.assign(new Error('fatal: repository not found'), { stderr: 'fatal: repository not found' })
    }
    await expect(cloneRepo(remote, dest, { run })).rejects.toThrow(/repository not found/)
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
