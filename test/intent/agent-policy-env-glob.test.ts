import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createToolPolicy } from '../../server/intent/agent-policy'

// Regression for verify recheck B2-a/B2-b: rg's --glob overrides --type and .gitignore, and `*.X` matches `.env.X`
const repo = mkdtempSync(join(tmpdir(), 'policy-env-'))
mkdirSync(join(repo, 'src'))
writeFileSync(join(repo, '.env.local'), 'S=1')
writeFileSync(join(repo, '.env.production'), 'S=1')
writeFileSync(join(repo, 'src/a.ts'), 'x')
const policy = createToolPolicy({ repoPath: repo, intentDir: join(repo, 'intent/x') })
const grep = (extra: Record<string, unknown>) => policy('Grep', { pattern: 'S', output_mode: 'content', ...extra })

describe('Grep cannot reach env files through glob/type', () => {
  it.each([
    [{ glob: '*.local' }],
    [{ glob: '*.production' }],
    [{ glob: '**/*.{local,ts}' }],
    [{ type: 'ts', glob: '.env' }],
    [{ type: 'ts', glob: '*' }],
    [{ type: 'ts', glob: '**/.*' }],
    [{ type: 'all' }],
    [{ type: 'sh' }]
  ])('denies %j', async (extra) => {
    expect((await grep(extra)).behavior).toBe('deny')
  })

  it.each([
    [{ glob: '*.ts' }],
    [{ type: 'ts' }],
    [{ glob: '**/*.{ts,vue}' }],
    [{ path: 'src/a.ts' }],
    [{ type: 'ts', glob: '*.ts' }],
    [{ glob: 'src/**/*.md' }]
  ])('allows %j', async (extra) => {
    expect((await grep(extra)).behavior).toBe('allow')
  })
})

describe('Glob patterns', () => {
  it('denies a leading ~ in the pattern', async () => {
    expect((await policy('Glob', { pattern: '~/.ssh/*' })).behavior).toBe('deny')
  })
})
