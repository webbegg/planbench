import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  answerIssue,
  createFeature,
  deferIssue,
  writeQuestionIssues,
  listFeatures,
  readFeature,
  removeSourceFile,
  ScratchError,
  updateState,
  writeBrief,
  writeSourceFile,
  writeStage,
  writeTriage
} from '../../server/scratch/store'
import { stageFingerprint, triageInputFingerprint } from '../../server/scratch/fingerprint'

let repo: string
const at = (...p: string[]) => join(repo, '.scratch', ...p)
const read = (...p: string[]) => readFile(at(...p), 'utf8')

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'scratch-store-'))
})
afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

const approval = (fingerprint: string) => ({ fingerprint, upstream: {}, approvedAt: '2026-11-25T10:00:00.000Z' })

describe('features', () => {
  it('creates a feature as a wayfinder map plus app state', async () => {
    await createFeature(repo, { slug: 'apple-pay', id: 'nb-1', title: 'Apple Pay checkout', risk: 'normal', brief: 'Buyers pay with Apple Pay.' })
    const map = await read('apple-pay', 'map.md')
    expect(map.startsWith('# Map: Apple Pay checkout\n\nLabel: wayfinder:map\n\n## Destination\n\nBuyers pay with Apple Pay.\n')).toBe(true)
    expect(map).toContain('## Decisions so far')
    expect(map).toContain('## Not yet specified')
    expect(JSON.parse(await read('apple-pay', 'state.json'))).toMatchObject({ version: 1, id: 'nb-1', risk: 'normal', approvals: {} })
    await expect(createFeature(repo, { slug: 'apple-pay', id: 'x', title: 'x', risk: 'low' })).rejects.toMatchObject({ status: 409 })
  })

  it('keeps the map\'s guidance comment when the Brief editor saves without it', async () => {
    await createFeature(repo, { slug: 'g', id: 'nb', title: 'G', risk: 'normal', brief: 'Ship.' })
    const comment = '<!-- one line per resolved ticket: [title](issues/NN-slug.md): gist -->'
    expect(await read('g', 'map.md')).toContain(comment)
    const fromEditor = (await readFeature(repo, 'g')).brief.markdown.replace(`${comment}\n\n`, '').replace('Ship.', 'Ship now.')
    expect(fromEditor).not.toContain('<!--')
    await writeBrief(repo, 'g', fromEditor)
    const map = await read('g', 'map.md')
    expect(map).toContain('Ship now.')
    expect(map).toContain(`## Decisions so far\n\n${comment}\n`)
  })

  it('reads the brief as the map body and fingerprints it', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    await writeBrief(repo, 'f', '## Destination\n\nShip.\n\n## Notes\n\n- n')
    expect(await read('f', 'map.md')).toBe('# Map: F\n\nLabel: wayfinder:map\n\n## Destination\n\nShip.\n\n## Notes\n\n- n\n')
    const feature = await readFeature(repo, 'f')
    expect(feature).toMatchObject({ slug: 'f', title: 'F', state: { id: 'nb', risk: 'normal' } })
    expect(feature.brief.markdown).toBe('## Destination\n\nShip.\n\n## Notes\n\n- n\n')
    expect(feature.brief.fingerprint).toBe(stageFingerprint(feature.brief.markdown))
  })

  it('writes stage files with a skills-style head and keeps header lines added outside the app', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    await writeStage(repo, 'f', 'spec', '## Problem\n\nP')
    expect(await read('f', 'spec.md')).toBe('# Spec: F\n\nMap: [map](map.md)\n\n## Problem\n\nP\n')
    await writeFile(at('f', 'spec.md'), '# Spec: F\n\nLabel: ready-for-agent\nMap: [map](map.md)\n\n## Problem\n\nP\n')
    const before = (await readFeature(repo, 'f')).stages.spec!.fingerprint
    await writeStage(repo, 'f', 'spec', '## Problem\n\nP2')
    expect(await read('f', 'spec.md')).toBe('# Spec: F\n\nLabel: ready-for-agent\nMap: [map](map.md)\n\n## Problem\n\nP2\n')
    expect((await readFeature(repo, 'f')).stages.spec!.fingerprint).not.toBe(before)
  })

  it('maps stages to research/README.md, design.md, plan.md, and quick to spec.md', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    await mkdir(at('f', 'research'), { recursive: true })
    await writeFile(at('f', 'research', 'topic.md'), '# Topic\n')
    await writeStage(repo, 'f', 'research', 'R')
    await writeStage(repo, 'f', 'design', 'D')
    await writeStage(repo, 'f', 'plan', 'P')
    expect(await read('f', 'research', 'README.md')).toBe('# Research: F\n\nMap: [map](../map.md)\n\nR\n')
    expect(await read('f', 'research', 'topic.md')).toBe('# Topic\n')
    expect(await read('f', 'design.md')).toContain('# Design: F')
    expect(await read('f', 'plan.md')).toContain('# Plan: F')
    await writeStage(repo, 'f', 'quick', 'Q')
    const { stages } = await readFeature(repo, 'f')
    expect(stages.spec!.docMarkdown).toBe('Q\n')
    expect(stages.quick!.docMarkdown).toBe('Q\n')
  })

  it('keeps approvals in state.json, so an edit outside the app shows as a new fingerprint', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    const record = await writeStage(repo, 'f', 'research', 'R')
    await updateState(repo, 'f', s => ({ ...s, approvals: { ...s.approvals, research: approval(record.fingerprint) } }))
    let { stages } = await readFeature(repo, 'f')
    expect(stages.research!.approval!.fingerprint).toBe(stages.research!.fingerprint)
    await writeFile(at('f', 'research', 'README.md'), '# Research: F\n\nR edited in git\n')
    ;({ stages } = await readFeature(repo, 'f'))
    expect(stages.research!.approval!.fingerprint).not.toBe(stages.research!.fingerprint)
  })

  it('serializes concurrent state updates', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    await Promise.all((['research', 'spec', 'design'] as const).map(key =>
      updateState(repo, 'f', s => ({ ...s, approvals: { ...s.approvals, [key]: approval(key) } }))))
    expect(Object.keys((await readFeature(repo, 'f')).state!.approvals).sort()).toEqual(['design', 'research', 'spec'])
    expect((await readdir(at('f'))).filter(f => f.includes('.tmp'))).toEqual([])
  })
})

describe('folders made by the skills', () => {
  beforeEach(async () => {
    await mkdir(at('herdr-look', 'issues'), { recursive: true })
    await writeFile(at('herdr-look', 'map.md'), '# Map: herdr look\n\nLabel: wayfinder:map\n\n## Destination\n\nMatch it.\n')
    await writeFile(at('herdr-look', 'spec.md'), '# Spec: herdr look\n\nLabel: ready-for-agent\n\n## Problem\n\nx\n')
    await writeFile(at('herdr-look', 'issues', '01-a.md'), '# A\n\nStatus: resolved\n')
    await mkdir(at('only-spec'), { recursive: true })
    await writeFile(at('only-spec', 'spec.md'), '# Spec: Only a spec\n\nbody\n')
    await mkdir(at('.hidden'), { recursive: true })
    await writeFile(at('stray.md'), 'x')
  })

  it('lists feature folders with their titles, newest first, skipping files and invalid names', async () => {
    await createFeature(repo, { slug: 'mine', id: 'nb', title: 'Mine', risk: 'low' })
    const list = await listFeatures(repo)
    expect(list.map(f => f.slug).sort()).toEqual(['herdr-look', 'mine', 'only-spec'])
    expect(list.find(f => f.slug === 'herdr-look')).toMatchObject({ title: 'herdr look', id: undefined })
    expect(list.find(f => f.slug === 'only-spec')!.title).toBe('Only a spec')
    expect(list.find(f => f.slug === 'mine')).toMatchObject({ id: 'nb', risk: 'low' })
  })

  it('reads them without writing anything', async () => {
    const before = await readdir(at('herdr-look'))
    const feature = await readFeature(repo, 'herdr-look')
    expect(feature.state).toBeUndefined()
    expect(feature.brief.markdown).toBe('## Destination\n\nMatch it.\n')
    expect(feature.stages.spec!.docMarkdown).toBe('## Problem\n\nx\n')
    expect(feature.stages.research).toBeUndefined()
    expect(await readdir(at('herdr-look'))).toEqual(before)
  })

  it('returns an empty list when the repo has no .scratch', async () => {
    await rm(join(repo, '.scratch'), { recursive: true })
    expect(await listFeatures(repo)).toEqual([])
  })

  it('creates state.json on the first app write', async () => {
    await updateState(repo, 'herdr-look', s => ({ ...s, risk: 'high' }), { id: 'nb-9' })
    expect(JSON.parse(await read('herdr-look', 'state.json'))).toMatchObject({ id: 'nb-9', risk: 'high', approvals: {} })
  })
})

describe('sources', () => {
  it('writes, lists and removes source files', async () => {
    await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
    const source = { id: 'abc-1', notebookId: 'nb', type: 'note' as const, title: 'Call notes', markdown: 'hello', meta: {}, fetchedAt: '2026-11-25T10:00:00.000Z' }
    await writeSourceFile(repo, 'f', source)
    expect((await readFeature(repo, 'f', 'nb')).sources).toEqual([source])
    await removeSourceFile(repo, 'f', 'abc-1')
    expect((await readFeature(repo, 'f', 'nb')).sources).toEqual([])
    await expect(writeSourceFile(repo, 'f', { ...source, id: '../x' })).rejects.toBeInstanceOf(ScratchError)
  })
})

describe('path safety', () => {
  it('rejects invalid slugs and missing features', async () => {
    await expect(readFeature(repo, '../etc')).rejects.toMatchObject({ status: 400 })
    await expect(readFeature(repo, 'nope')).rejects.toMatchObject({ status: 404 })
  })

  it('rejects a symlinked feature folder or stage file', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'scratch-outside-'))
    try {
      await mkdir(at(), { recursive: true })
      await symlink(outside, at('linked'))
      await expect(readFeature(repo, 'linked')).rejects.toMatchObject({ status: 400 })
      await createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })
      await writeFile(join(outside, 'secret.md'), 'secret')
      await symlink(join(outside, 'secret.md'), at('f', 'design.md'))
      await expect(readFeature(repo, 'f')).rejects.toMatchObject({ status: 400 })
      await expect(writeStage(repo, 'f', 'design', 'overwrite')).rejects.toMatchObject({ status: 400 })
      expect(await readFile(join(outside, 'secret.md'), 'utf8')).toBe('secret')
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('rejects a .scratch that is a symlink', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'scratch-outside-'))
    try {
      await symlink(outside, join(repo, '.scratch'))
      await expect(createFeature(repo, { slug: 'f', id: 'nb', title: 'F', risk: 'normal' })).rejects.toMatchObject({ status: 400 })
      expect(await readdir(outside)).toEqual([])
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe('triage', () => {
  const gap = (title: string, patch: Record<string, unknown> = {}) => ({ type: 'grilling' as const, title, question: `${title}?`, why: 'w', blocking: true, ...patch })
  const result = (gaps: ReturnType<typeof gap>[], fog: string[] = ['Refunds later']) => ({
    verdict: 'needs-info' as const, risk: 'high' as const, summary: 's', reasons: ['r'], touchedAreas: [], gaps, fog
  })

  beforeEach(async () => {
    await createFeature(repo, { slug: 'pay', id: 'nb-1', title: 'Pay', risk: 'normal', brief: 'Pay with Apple Pay.' })
  })

  it('writes one ticket per gap, the fog into the map and the record into state.json', async () => {
    const record = await writeTriage(repo, 'pay', result([gap('Limits'), gap('Regions', { type: 'research', blocking: false })]), [])
    expect(record.gaps.map(g => g.issue)).toEqual(['issues/01-limits.md', 'issues/02-regions.md'])
    expect(await read('pay', 'issues', '02-regions.md')).toContain('Type: research')
    const map = await read('pay', 'map.md')
    expect(map).toContain('## Not yet specified\n\n- Refunds later\n')
    expect(map).toContain('## Destination\n\nPay with Apple Pay.')
    const state = JSON.parse(await read('pay', 'state.json'))
    expect(state.triage).toMatchObject({ verdict: 'needs-info', risk: 'high', inputFingerprint: record.inputFingerprint })
    expect(state.risk).toBe('normal')
    const feature = await readFeature(repo, 'pay')
    expect(feature.state?.triage?.ranAt).toBe(record.ranAt)
    expect(feature.issues.map(i => i.file)).toEqual(['issues/01-limits.md', 'issues/02-regions.md'])
  })

  it('re-runs replace only untouched triage tickets', async () => {
    await writeTriage(repo, 'pay', result([gap('Limits'), gap('Regions')]), [])
    await writeFile(at('pay', 'issues', '01-limits.md'), `${await read('pay', 'issues', '01-limits.md')}\n## Answer\n\n1000 EUR\n`)
    const record = await writeTriage(repo, 'pay', result([gap('Limits'), gap('Owner')]), [])
    expect(record.gaps.map(g => g.issue)).toEqual(['issues/01-limits.md', 'issues/02-owner.md'])
    expect((await readdir(at('pay', 'issues'))).sort()).toEqual(['01-limits.md', '02-owner.md'])
    expect(await read('pay', 'issues', '01-limits.md')).toContain('1000 EUR')
  })

  it('the intake fingerprint ignores the sections triage and grilling write, but not the Destination or sources', async () => {
    const record = await writeTriage(repo, 'pay', result([gap('Limits')]), ['src1'])
    const feature = await readFeature(repo, 'pay')
    expect(triageInputFingerprint(feature.brief.markdown, ['src1'])).toBe(record.inputFingerprint)
    const withDecision = feature.brief.markdown.replace('## Decisions so far', '## Decisions so far\n\n- [Limits](issues/01-limits.md): 1000 EUR')
    expect(triageInputFingerprint(withDecision, ['src1'])).toBe(record.inputFingerprint)
    expect(triageInputFingerprint(feature.brief.markdown.replace('Apple Pay', 'Google Pay'), ['src1'])).not.toBe(record.inputFingerprint)
    expect(triageInputFingerprint(feature.brief.markdown, ['src1', 'src2'])).not.toBe(record.inputFingerprint)
  })

  it('answering a ticket resolves it and indexes it in the map, without making triage stale', async () => {
    const record = await writeTriage(repo, 'pay', result([gap('Limits'), gap('Owner')]), [])
    const issue = await answerIssue(repo, 'pay', 'issues/01-limits.md', 'Up to 1000 EUR.')
    expect(issue).toMatchObject({ file: 'issues/01-limits.md', status: 'resolved', answer: 'Up to 1000 EUR.' })
    expect(await read('pay', 'issues', '01-limits.md')).toMatch(/Status: resolved[\s\S]*## Answer\n\nUp to 1000 EUR\.\n/)
    const feature = await readFeature(repo, 'pay')
    expect(feature.brief.markdown).toContain('- [Limits](issues/01-limits.md): Up to 1000 EUR.')
    expect(triageInputFingerprint(feature.brief.markdown, [])).toBe(record.inputFingerprint)
    // a re-run keeps the answered ticket and does not ask it again
    const again = await writeTriage(repo, 'pay', result([gap('Limits'), gap('Owner')]), [])
    expect(again.gaps.map(g => g.issue)).toEqual(['issues/01-limits.md', 'issues/02-owner.md'])
    expect(await read('pay', 'issues', '01-limits.md')).toContain('Up to 1000 EUR.')
  })

  it('deciding later defers a non-blocking ticket on an assumption the map records, and a later answer replaces it', async () => {
    await writeTriage(repo, 'pay', result([gap('Limits', { blocking: false }), gap('Owner')]), [])
    const issue = await deferIssue(repo, 'pay', 'issues/01-limits.md', '1000 EUR')
    expect(issue).toMatchObject({ status: 'deferred', assumption: '1000 EUR' })
    expect((await readFeature(repo, 'pay')).brief.markdown).toContain('- [Limits](issues/01-limits.md): Assumed: 1000 EUR (decide later)')
    await answerIssue(repo, 'pay', 'issues/01-limits.md', '500 EUR')
    const brief = (await readFeature(repo, 'pay')).brief.markdown
    expect(brief).toContain('- [Limits](issues/01-limits.md): 500 EUR')
    expect(brief).not.toContain('Assumed')
    // Blocking questions can't be put off
    await expect(deferIssue(repo, 'pay', 'issues/02-owner.md', 'x')).rejects.toMatchObject({ status: 409 })
  })

  it('found questions become tickets; finding more only adds, never drops unanswered ones (verify B1), and repeats are skipped', async () => {
    await writeTriage(repo, 'pay', result([gap('Limits')]), [])
    const first = await writeQuestionIssues(repo, 'pay', [gap('Limits'), gap('Wallets', { blocking: false, options: [{ label: 'Apple only', consequence: 'c1' }, { label: 'Both', consequence: 'c2' }], recommendedOption: 1 })])
    expect(first.map(i => i.file)).toEqual(['issues/01-limits.md', 'issues/02-wallets.md'])
    expect(await read('pay', 'issues', '02-wallets.md')).toMatch(/Recommended: B\nSource: questions/)
    // The model is told not to re-ask existing tickets, so a second run returns only new ones
    const again = await writeQuestionIssues(repo, 'pay', [gap('Refunds'), gap('Wallets')])
    expect(again.map(i => i.file)).toEqual(['issues/03-refunds.md', 'issues/02-wallets.md'])
    expect((await readdir(at('pay', 'issues'))).sort()).toEqual(['01-limits.md', '02-wallets.md', '03-refunds.md'])
    expect(await writeQuestionIssues(repo, 'pay', [])).toEqual([])
    expect(await readdir(at('pay', 'issues'))).toHaveLength(3)
  })

  it('only questions can be decided later, and answering drops the assumption', async () => {
    await writeTriage(repo, 'pay', result([gap('Limits', { blocking: false })]), [])
    await writeFile(at('pay', 'issues', '05-task.md'), '# Task\n\nType: task\nStatus: open\nSource: plan\n')
    await expect(deferIssue(repo, 'pay', 'issues/05-task.md', 'x')).rejects.toMatchObject({ status: 409 })
    await deferIssue(repo, 'pay', 'issues/01-limits.md', '1000 EUR')
    const answered = await answerIssue(repo, 'pay', 'issues/01-limits.md', '500 EUR')
    expect(answered.assumption).toBeUndefined()
    expect(await read('pay', 'issues', '01-limits.md')).not.toContain('Assumption:')
  })

  it('answering rejects anything but an existing ticket file', async () => {
    await writeTriage(repo, 'pay', result([gap('Limits')]), [])
    for (const file of ['map.md', 'issues/../map.md', 'issues/09-nope.md', '../x/issues/01-limits.md', 'issues/01-Limits.md']) {
      await expect(answerIssue(repo, 'pay', file, 'x')).rejects.toBeInstanceOf(ScratchError)
    }
    await expect(answerIssue(repo, 'pay', 'issues/01-limits.md', '   ')).rejects.toBeInstanceOf(ScratchError)
  })

  it('state updates keep the triage record and keys the app does not know', async () => {
    await writeTriage(repo, 'pay', result([]), [])
    const state = JSON.parse(await read('pay', 'state.json'))
    await writeFile(at('pay', 'state.json'), JSON.stringify({ ...state, custom: { keep: true } }))
    await updateState(repo, 'pay', s => ({ ...s, risk: 'high' }))
    const next = JSON.parse(await read('pay', 'state.json'))
    expect(next).toMatchObject({ risk: 'high', custom: { keep: true }, triage: { verdict: 'needs-info' } })
  })
})
