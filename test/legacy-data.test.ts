import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moveLegacyDataDir } from '../server/utils/legacy-data'

describe('moveLegacyDataDir', () => {
  let base: string
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'planbench-legacy-'))
  })
  afterEach(() => rm(base, { recursive: true, force: true }))

  it('moves the old artifactos folder to the new place once', async () => {
    await mkdir(join(base, 'artifactos', 'notebooks'), { recursive: true })
    await writeFile(join(base, 'artifactos', 'notebooks', 'a.json'), '{"id":"a"}')
    expect(moveLegacyDataDir(join(base, 'artifactos'), join(base, 'planbench'))).toBe(true)
    expect(await readFile(join(base, 'planbench', 'notebooks', 'a.json'), 'utf8')).toBe('{"id":"a"}')
    expect(moveLegacyDataDir(join(base, 'artifactos'), join(base, 'planbench'))).toBe(false)
  })

  it('never overwrites data already in the new place', async () => {
    await mkdir(join(base, 'artifactos'), { recursive: true })
    await writeFile(join(base, 'artifactos', 'old.json'), 'old')
    await mkdir(join(base, 'planbench'), { recursive: true })
    await writeFile(join(base, 'planbench', 'new.json'), 'new')
    expect(moveLegacyDataDir(join(base, 'artifactos'), join(base, 'planbench'))).toBe(false)
    expect(await readFile(join(base, 'artifactos', 'old.json'), 'utf8')).toBe('old')
    expect(await readFile(join(base, 'planbench', 'new.json'), 'utf8')).toBe('new')
  })

  it('moves into an empty new folder (the dev server creates it before plugins run)', async () => {
    await mkdir(join(base, 'artifactos'), { recursive: true })
    await writeFile(join(base, 'artifactos', 'old.json'), 'old')
    await mkdir(join(base, 'planbench'))
    expect(moveLegacyDataDir(join(base, 'artifactos'), join(base, 'planbench'))).toBe(true)
    expect(await readFile(join(base, 'planbench', 'old.json'), 'utf8')).toBe('old')
  })

  it('does nothing when there is no old folder', () => {
    expect(moveLegacyDataDir(join(base, 'artifactos'), join(base, 'planbench'))).toBe(false)
  })
})
