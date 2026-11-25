import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { browseFolders, expandHome, inspectFolder } from '../../server/projects/local'

let root: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'local-')))
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function fakeRepo(path: string, { branch = 'main', origin }: { branch?: string, origin?: string } = {}) {
  await mkdir(join(path, '.git'), { recursive: true })
  await writeFile(join(path, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`)
  await writeFile(join(path, '.git', 'config'), `[core]\n\tbare = false\n${origin ? `[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` : ''}`)
}

describe('expandHome', () => {
  it('expands ~ and ~/ and leaves other paths alone', () => {
    expect(expandHome('~', '/home/me')).toBe('/home/me')
    expect(expandHome('~/dev/shop', '/home/me')).toBe('/home/me/dev/shop')
    // A trailing separator means "list this folder" and must survive
    expect(expandHome('~/', '/home/me')).toBe('/home/me/')
    expect(expandHome('~/dev/', '/home/me')).toBe('/home/me/dev/')
    expect(expandHome('/srv/x', '/home/me')).toBe('/srv/x')
    expect(expandHome('~other/x', '/home/me')).toBe('~other/x')
  })
})

describe('inspectFolder', () => {
  it('reads branch, origin and name of a repository root from its files (no git process)', async () => {
    const repo = join(root, 'shop')
    await fakeRepo(repo, { branch: 'feat/pay', origin: 'git@github.com:acme/shop.git' })
    expect(await inspectFolder(repo)).toEqual({
      path: repo, exists: true, isDirectory: true, isRepo: true, root: repo,
      branch: 'feat/pay', remote: 'git@github.com:acme/shop.git', name: 'shop'
    })
  })

  it('points a subfolder at its repository root', async () => {
    const repo = join(root, 'mono')
    await fakeRepo(repo)
    await mkdir(join(repo, 'packages', 'api'), { recursive: true })
    expect(await inspectFolder(join(repo, 'packages', 'api'))).toMatchObject({ isRepo: true, root: repo, name: 'api' })
  })

  it('follows a worktree .git file to its branch', async () => {
    const gitdir = join(root, 'main-repo', '.git', 'worktrees', 'wt')
    await mkdir(gitdir, { recursive: true })
    await writeFile(join(gitdir, 'HEAD'), 'ref: refs/heads/wt-branch\n')
    const wt = join(root, 'wt')
    await mkdir(wt)
    await writeFile(join(wt, '.git'), `gitdir: ${gitdir}\n`)
    expect(await inspectFolder(wt)).toMatchObject({ isRepo: true, root: wt, branch: 'wt-branch' })
  })

  it('tells plain folders, files and missing paths apart', async () => {
    await mkdir(join(root, 'plain'))
    await writeFile(join(root, 'file.txt'), 'x')
    expect(await inspectFolder(join(root, 'plain'))).toMatchObject({ exists: true, isDirectory: true, isRepo: false })
    expect(await inspectFolder(join(root, 'plain')).then(i => i.root)).toBeUndefined()
    expect(await inspectFolder(join(root, 'file.txt'))).toMatchObject({ exists: true, isDirectory: false, isRepo: false })
    expect(await inspectFolder(join(root, 'nope'))).toMatchObject({ exists: false, isDirectory: false, isRepo: false })
  })

  it('reports a detached HEAD without a branch', async () => {
    const repo = join(root, 'det')
    await fakeRepo(repo)
    await writeFile(join(repo, '.git', 'HEAD'), 'a'.repeat(40))
    expect(await inspectFolder(repo)).toMatchObject({ isRepo: true, branch: undefined })
  })
})

describe('browseFolders', () => {
  beforeEach(async () => {
    await fakeRepo(join(root, 'Shop'))
    await mkdir(join(root, 'shipping'))
    await mkdir(join(root, 'api'))
    await mkdir(join(root, '.config'))
    await writeFile(join(root, 'shell.txt'), 'x')
  })

  it('lists the folders of a path ending in a separator, folders only, repos flagged', async () => {
    const out = await browseFolders(`${root}/`, { home: root })
    expect(out.parentPath).toBe(root)
    expect(out.entries.map(e => e.name)).toEqual(['api', 'shipping', 'Shop'])
    expect(out.entries.find(e => e.name === 'Shop')).toEqual({ name: 'Shop', fullPath: join(root, 'Shop'), isRepo: true })
    expect(out.entries.find(e => e.name === 'api')?.isRepo).toBe(false)
  })

  it('filters the parent by the last segment, ignoring case; dot-folders only when asked', async () => {
    expect((await browseFolders(join(root, 'sh'), { home: root })).entries.map(e => e.name)).toEqual(['shipping', 'Shop'])
    expect((await browseFolders(join(root, '.c'), { home: root })).entries.map(e => e.name)).toEqual(['.config'])
  })

  it('expands ~, includes links to folders, and returns nothing for a missing folder', async () => {
    await symlink(join(root, 'api'), join(root, 'api-link'))
    expect((await browseFolders('~/a', { home: root })).entries.map(e => e.name)).toEqual(['api', 'api-link'])
    expect((await browseFolders('~/', { home: root })).parentPath).toBe(root)
    expect(await browseFolders(`${root}/missing/`, { home: root })).toMatchObject({ entries: [] })
  })

  it('refuses relative paths', async () => {
    await expect(browseFolders('dev/x', { home: root })).rejects.toThrow(/absolute/)
  })
})
