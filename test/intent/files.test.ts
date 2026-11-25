import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IntentFileError, readIntentFile } from '../../server/intent/files'

const SLUG = 'feat'
let repo: string
let outside: string
let dir: string

beforeEach(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), 'files-repo-')))
  outside = await realpath(await mkdtemp(join(tmpdir(), 'files-outside-')))
  dir = join(repo, 'intent', SLUG)
  await mkdir(join(dir, 'context'), { recursive: true })
  await writeFile(join(dir, 'INTENT.md'), '# Intent\n')
  await writeFile(join(dir, 'context', 'codebase.md'), '# Codebase\n')
  await writeFile(join(dir, 'notes.txt'), 'x')
  await writeFile(join(repo, 'README.md'), '# Readme\n')
  await writeFile(join(outside, 'secret.md'), 'secret')
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

async function status(rel: string) {
  try {
    await readIntentFile(repo, SLUG, rel)
    return 200
  } catch (e) {
    expect(e).toBeInstanceOf(IntentFileError)
    return (e as IntentFileError).status
  }
}

describe('readIntentFile', () => {
  it('reads markdown files in the intent folder', async () => {
    expect(await readIntentFile(repo, SLUG, 'INTENT.md')).toEqual({ path: 'INTENT.md', content: '# Intent\n' })
    expect((await readIntentFile(repo, SLUG, 'context/codebase.md')).content).toBe('# Codebase\n')
  })

  it('rejects traversal, absolute paths and non-markdown files', async () => {
    expect(await status('../../README.md')).toBe(400)
    expect(await status('context/../../../README.md')).toBe(400)
    expect(await status(join(dir, 'INTENT.md'))).toBe(400)
    expect(await status('/etc/passwd.md')).toBe(400)
    expect(await status('notes.txt')).toBe(400)
    expect(await status('')).toBe(400)
    expect(await status('a\0.md')).toBe(400)
    expect(await status('..\\x.md')).toBe(400)
  })

  it('returns 404 for missing files and directories', async () => {
    expect(await status('spec.md')).toBe(404)
    await mkdir(join(dir, 'dir.md'))
    expect(await status('dir.md')).toBe(404)
  })

  it('rejects symlinks that escape the intent folder', async () => {
    await symlink(join(outside, 'secret.md'), join(dir, 'leak.md'))
    expect(await status('leak.md')).toBe(400)
    await symlink(outside, join(dir, 'out'))
    expect(await status('out/secret.md')).toBe(400)
  })

  it('rejects files over 1MB', async () => {
    await writeFile(join(dir, 'big.md'), 'x'.repeat(1024 * 1024 + 1))
    expect(await status('big.md')).toBe(413)
  })

  it('rejects an invalid slug or repo path', async () => {
    await expect(readIntentFile(repo, '../x', 'INTENT.md')).rejects.toMatchObject({ status: 400 })
    await expect(readIntentFile('relative', SLUG, 'INTENT.md')).rejects.toMatchObject({ status: 400 })
  })
})
