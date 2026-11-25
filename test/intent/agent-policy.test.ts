import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createToolPolicy } from '../../server/intent/agent-policy'

let repo: string
let outside: string
let policy: ReturnType<typeof createToolPolicy>

const opts = { signal: new AbortController().signal }

beforeEach(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), 'policy-repo-')))
  outside = await realpath(await mkdtemp(join(tmpdir(), 'policy-outside-')))
  await mkdir(join(repo, 'src'), { recursive: true })
  await writeFile(join(repo, 'src', 'a.ts'), 'export {}')
  await writeFile(join(outside, 'secret.md'), 'x')
  policy = createToolPolicy({ repoPath: repo })
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

async function decide(tool: string, input: Record<string, unknown>) {
  return (await policy(tool, input, opts)).behavior
}

describe('read-only tools', () => {
  it('allows reading inside the repo (absolute and relative paths)', async () => {
    expect(await decide('Read', { file_path: join(repo, 'src', 'a.ts') })).toBe('allow')
    expect(await decide('Read', { file_path: 'src/a.ts' })).toBe('allow')
    expect(await decide('Glob', { pattern: '**/*.ts' })).toBe('allow')
    expect(await decide('Glob', { pattern: '**/*.ts', path: join(repo, 'src') })).toBe('allow')
    expect(await decide('Grep', { pattern: 'export', glob: '*.ts' })).toBe('allow')
    expect(await decide('Grep', { pattern: 'export', path: 'src', glob: '**/*.{ts,vue}' })).toBe('allow')
    expect(await decide('Grep', { pattern: 'export', type: 'ts' })).toBe('allow')
    expect(await decide('Grep', { pattern: 'export', path: 'src/a.ts', output_mode: 'content' })).toBe('allow')
    expect(await decide('LS', { path: repo })).toBe('allow')
    expect(await decide('NotebookRead', { notebook_path: 'src/x.ipynb' })).toBe('allow')
    expect(await decide('TodoWrite', { todos: [] })).toBe('allow')
  })

  it('denies reads outside the repo', async () => {
    expect(await decide('Read', { file_path: join(outside, 'secret.md') })).toBe('deny')
    expect(await decide('Read', { file_path: '/etc/passwd' })).toBe('deny')
    expect(await decide('Read', { file_path: '../../etc/passwd' })).toBe('deny')
    expect(await decide('Read', { file_path: 'src/../../x' })).toBe('deny')
    expect(await decide('Grep', { pattern: 'x', path: outside })).toBe('deny')
    expect(await decide('LS', { path: '/' })).toBe('deny')
    expect(await decide('Glob', { pattern: '*', path: '..' })).toBe('deny')
  })

  it('denies glob patterns that escape the search root', async () => {
    expect(await decide('Glob', { pattern: '/etc/**' })).toBe('deny')
    expect(await decide('Glob', { pattern: '../**/*.md' })).toBe('deny')
    expect(await decide('Grep', { pattern: 'x', glob: '../*' })).toBe('deny')
  })

  it('denies reads through a symlink that points outside the repo', async () => {
    await symlink(outside, join(repo, 'link'))
    expect(await decide('Read', { file_path: join(repo, 'link', 'secret.md') })).toBe('deny')
    expect(await decide('Grep', { pattern: 'x', path: 'link' })).toBe('deny')
  })

  it('denies reading env files with secrets', async () => {
    expect(await decide('Read', { file_path: '.env' })).toBe('deny')
    expect(await decide('Read', { file_path: 'apps/web/.env.local' })).toBe('deny')
    expect(await decide('Read', { file_path: '.env.example' })).toBe('allow')
  })

  it('denies other files that commonly hold secrets (advisory)', async () => {
    for (const file_path of ['.envrc', 'prod.env', '.dev.vars', '.npmrc', '.netrc', '.pypirc', 'certs/server.pem', 'certs/server.key', 'id_rsa', 'deploy/id_ed25519', '.git/config', '.git/HEAD', 'sub/.git/config']) {
      expect(await decide('Read', { file_path }), file_path).toBe('deny')
    }
    expect(await decide('Grep', { pattern: 'x', path: '.git/config' })).toBe('deny')
    expect(await decide('LS', { path: '.git' })).toBe('deny')
    // Case variants (case-insensitive filesystems)
    for (const file_path of ['.GIT/config', '.Npmrc', 'ID_RSA']) expect(await decide('Read', { file_path }), file_path).toBe('deny')
    // Directory-wide YAML search would print .yarnrc.yml (rg searches hidden files): verify B1
    expect(await decide('Grep', { pattern: 'Token', type: 'yaml' })).toBe('deny')
    for (const glob of ['**/*.yml', '*.{yml,yaml}', '*.yaml']) expect(await decide('Grep', { pattern: 'Token', glob }), glob).toBe('deny')
    for (const file_path of ['src/env.ts', 'README.md', '.gitignore', 'keys.md', 'docs/.github/x.md']) {
      expect(await decide('Read', { file_path }), file_path).not.toBe('deny')
    }
  })

  it('denies a missing or non-string path', async () => {
    expect(await decide('Read', {})).toBe('deny')
    expect(await decide('Read', { file_path: 42 })).toBe('deny')
  })
})

describe('path spellings the CLI normalizes (verify B1)', () => {
  it('denies ~ and whitespace-padded search paths', async () => {
    for (const path of ['~', '~/.ssh', '~root', ` ${outside}`, `${outside} `, ' /etc', ' src'])
      for (const tool of ['Grep', 'Glob'])
        expect(await decide(tool, { pattern: 'x', glob: '*.ts', path }), `${tool} ${JSON.stringify(path)}`).toBe('deny')
  })

  it('denies ~ and whitespace-padded Read paths', async () => {
    expect(await decide('Read', { file_path: '~/.ssh/id_rsa' })).toBe('deny')
    expect(await decide('Read', { file_path: ' /etc/passwd' })).toBe('deny')
  })
})

describe('env files via search (verify B2)', () => {
  it('denies Grep globs that could match env files, keeps extension globs', async () => {
    for (const glob of ['.env', '.env*', '**/.env.local', '{.env,x}', '*', '**', '**/*', '.*', '*env*', '*.env'])
      expect(await decide('Grep', { pattern: 'x', glob }), glob).toBe('deny')
    expect(await decide('Grep', { pattern: 'x', glob: '*.md' })).toBe('allow')
  })

  it('denies unscoped directory searches (no glob/type) in every output mode', async () => {
    for (const output_mode of [undefined, 'content', 'files_with_matches', 'count'])
      expect(await decide('Grep', { pattern: 'x', output_mode }), String(output_mode)).toBe('deny')
    expect(await decide('Grep', { pattern: 'x', path: 'src' })).toBe('deny')
  })

  it('denies env-like rg types', async () => {
    expect(await decide('Grep', { pattern: 'x', type: 'env' })).toBe('deny')
  })
})

describe('write tools', () => {
  it('denies every write: the agents only read the repository', async () => {
    for (const tool of ['Write', 'Edit', 'MultiEdit']) {
      for (const file_path of [join(repo, 'src', 'a.ts'), join(repo, '.scratch', 'feat', 'issues', '01-x.md'), 'notes.md']) {
        const result = await policy(tool, { file_path }, opts)
        expect(result.behavior, `${tool} ${file_path}`).toBe('deny')
        if (result.behavior === 'deny') expect(result.message).toContain('read-only')
      }
    }
  })
})

describe('other tools', () => {
  it('allows only read-only GitHub MCP tools', async () => {
    expect(await decide('mcp__github__get_issue', { owner: 'a' })).toBe('allow')
    expect(await decide('mcp__github__list_pull_requests', {})).toBe('allow')
    expect(await decide('mcp__github__search_code', {})).toBe('allow')
    expect(await decide('mcp__github__create_issue', {})).toBe('deny')
    expect(await decide('mcp__github__merge_pull_request', {})).toBe('deny')
    expect(await decide('mcp__other__get_thing', {})).toBe('deny')
  })

  it('denies shell, web, subagents, notebook edits and unknown tools with a message', async () => {
    for (const tool of ['Bash', 'WebFetch', 'WebSearch', 'Task', 'NotebookEdit', 'KillShell', 'Whatever']) {
      const result = await policy(tool, {}, opts)
      expect(result.behavior, tool).toBe('deny')
      if (result.behavior === 'deny') expect(result.message).toContain(tool)
    }
  })
})
