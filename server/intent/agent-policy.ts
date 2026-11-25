import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk'

/**
 * Tool policy for the "Build intent" agent, which runs with `cwd` = the user's real repo.
 * Reads are limited to the repo; writes only to `intent/<slug>/` minus the files owned by the
 * deterministic writer; GitHub MCP tools only when read-only; everything else is denied.
 */

export interface ToolPolicyOptions {
  /** Absolute repository root (the agent's cwd). */
  repoPath: string
  /** Absolute `<repoPath>/intent/<slug>`; without it every write is denied (read-only agents such as triage). */
  intentDir?: string
}

/** `canUseTool`-compatible; the decision only depends on the tool name and input. */
export type ToolPolicy = (toolName: string, input: Record<string, unknown>, options?: unknown) => Promise<PermissionResult>

const READ_TOOLS: Record<string, string[]> = {
  Read: ['file_path'],
  Glob: ['path'],
  Grep: ['path'],
  LS: ['path'],
  NotebookRead: ['notebook_path'],
  TodoWrite: []
}
/** Tools whose path argument is required (the others default to the cwd). */
const REQUIRED_PATH = new Set(['Read', 'LS', 'NotebookRead'])
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])
const GITHUB_MCP_PREFIX = 'mcp__github__'
const READ_ONLY_MCP_RE = /^(?:get|list|search)_/
/** Writer-owned paths, relative to the intent dir. `context/sources` covers the folder and everything below it. */
const PROTECTED = ['context/sources', 'context/notebook.md', 'context/sources.md', 'context/.generated']
/** `.env`, `.env.local`, ... (but not the committed `.env.example` / `.env.sample`). */
const ENV_FILE_RE = /^\.env(?:\..+)?$/
const ENV_TEMPLATE_RE = /^\.env\.(?:example|sample|template|dist)$/

function deny(message: string): PermissionResult {
  return { behavior: 'deny', message }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Real path of `path`, resolving symlinks of the deepest existing ancestor (the rest may not exist yet).
 * Dangling symlinks are followed too, since writing through one creates its target.
 */
function realTarget(path: string): string {
  const missing: string[] = []
  let current = path
  let hops = 0
  for (;;) {
    try {
      return join(realpathSync(current), ...missing.reverse())
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err
      if (isSymlink(current)) {
        if (++hops > 40) throw new Error(`Too many symlinks: ${path}`, { cause: err })
        current = resolve(dirname(current), readlinkSync(current))
        continue
      }
      const parent = dirname(current)
      if (parent === current) return path
      missing.push(basename(current))
      current = parent
    }
  }
}

function isInside(root: string, target: string, allowRoot = true): boolean {
  const rel = relative(root, target)
  if (!rel) return allowRoot
  return !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

function hasParentSegment(pattern: string): boolean {
  return pattern.split(/[\\/]/).includes('..')
}

/**
 * The CLI trims path inputs and expands `~` before using them, but the policy sees the raw value.
 * Reject those spellings instead of guessing how they will be normalized.
 */
function ambiguousPath(value: string): boolean {
  return value !== value.trim() || value.startsWith('~')
}

/**
 * Grep globs must select files by a known source/doc extension (`*.ts`, `**\/*.{ts,vue}`, `src/**\/*.md`).
 * ripgrep's --glob overrides --type and .gitignore and searches hidden files, so `*.local` would match
 * `.env.local`: an allowlist of extensions is the only shape that can't reach env files.
 */
const GREP_GLOB_RE = /^(?:[\w.-]+\/|\*\*\/)*\*\.(?:([A-Za-z0-9]+)|\{([A-Za-z0-9]+(?:,[A-Za-z0-9]+)*)\})$/
const SEARCHABLE_EXTENSIONS = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro',
  'md', 'mdx', 'txt', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'graphql', 'gql', 'prisma', 'sql', 'proto',
  'css', 'scss', 'sass', 'less', 'html',
  'py', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'rb', 'php', 'cs', 'fs', 'swift', 'm', 'mm', 'c', 'h', 'cc', 'cpp', 'hpp',
  'dart', 'ex', 'exs', 'erl', 'clj', 'lua', 'r', 'zig', 'tf', 'hcl', 'gradle'
])
/** ripgrep `--type` names whose globs are plain source/doc extensions (never `.env*`). */
const SEARCHABLE_RG_TYPES = new Set([
  'ts', 'js', 'vue', 'svelte', 'md', 'markdown', 'json', 'yaml', 'toml', 'xml', 'graphql', 'protobuf', 'sql',
  'css', 'sass', 'less', 'html', 'py', 'go', 'rust', 'java', 'kotlin', 'scala', 'ruby', 'php', 'csharp', 'fsharp',
  'swift', 'objc', 'c', 'cpp', 'dart', 'elixir', 'erlang', 'clojure', 'lua', 'r', 'zig', 'terraform', 'gradle'
])

function isSafeGrepGlob(glob: string): boolean {
  const match = GREP_GLOB_RE.exec(glob)
  if (!match) return false
  const extensions = (match[1] ?? match[2] ?? '').toLowerCase().split(',')
  return extensions.every(ext => SEARCHABLE_EXTENSIONS.has(ext))
}

export function createToolPolicy({ repoPath, intentDir }: ToolPolicyOptions): ToolPolicy {
  const resolveFrom = (value: string) => realTarget(resolve(repoPath, value))

  function checkReadPath(tool: string, key: string, value: unknown): PermissionResult | undefined {
    if (value === undefined && !REQUIRED_PATH.has(tool)) return undefined
    if (typeof value !== 'string' || !value) return deny(`${tool}: "${key}" must be a path inside the repository`)
    if (ambiguousPath(value)) return deny(`${tool}: use a plain absolute or repo-relative path (no ~ or surrounding spaces)`)
    const target = resolveFrom(value)
    if (!isInside(realTarget(repoPath), target)) return deny(`${tool}: ${value} is outside the repository`)
    const name = basename(target)
    if (ENV_FILE_RE.test(name) && !ENV_TEMPLATE_RE.test(name)) return deny(`${tool}: reading env files (${value}) is not allowed`)
    return undefined
  }

  function checkWritePath(tool: string, value: unknown): PermissionResult | undefined {
    if (!intentDir) return deny(`${tool}: this agent is read-only`)
    if (typeof value !== 'string' || !value) return deny(`${tool}: "file_path" must be a path inside the intent folder`)
    if (ambiguousPath(value)) return deny(`${tool}: use a plain absolute or repo-relative path (no ~ or surrounding spaces)`)
    const target = resolveFrom(value)
    const root = realTarget(intentDir)
    if (!isInside(root, target, false)) {
      return deny(`${tool}: ${value} is outside ${relative(repoPath, intentDir)}/; only the intent folder may be written`)
    }
    for (const rel of PROTECTED) {
      if (isInside(join(root, rel), target)) {
        return deny(`${tool}: ${relative(repoPath, intentDir)}/${rel} is generated by artifactos and must not be modified`)
      }
    }
    return undefined
  }

  /** Directory-wide Grep must be narrowed by `type` or an extension glob so it can't read `.env` contents. */
  function checkGrepScope(input: Record<string, unknown>): PermissionResult | undefined {
    const { glob, type, path } = input
    const hasType = typeof type === 'string' && type !== ''
    const hasGlob = typeof glob === 'string' && glob !== ''
    // Both are checked: a glob overrides the type filter in ripgrep
    if (hasType && !SEARCHABLE_RG_TYPES.has((type as string).toLowerCase())) {
      return deny(`Grep: type "${type}" is not allowed; use a source/doc type such as "ts", "vue", "md", "py"`)
    }
    if (hasGlob && !isSafeGrepGlob(glob as string)) {
      return deny(`Grep: glob "${glob}" is not allowed; select files by source/doc extension, e.g. "*.ts" or "**/*.{ts,vue}"`)
    }
    if (hasType || hasGlob) return undefined
    // A single, already-checked regular file needs no narrowing
    if (typeof path === 'string' && path) {
      try {
        if (statSync(resolveFrom(path)).isFile()) return undefined
      } catch {
        // fall through to deny
      }
    }
    return deny('Grep: narrow directory searches with "type" (e.g. "ts") or an extension "glob" (e.g. "*.ts")')
  }

  function decide(toolName: string, input: Record<string, unknown>): PermissionResult {
    if (toolName in READ_TOOLS) {
      for (const key of READ_TOOLS[toolName]!) {
        const problem = checkReadPath(toolName, key, input[key])
        if (problem) return problem
      }
      for (const key of ['pattern', 'glob'] as const) {
        if (key === 'pattern' && toolName !== 'Glob') continue
        const value = input[key]
        if (typeof value === 'string' && (isAbsolute(value) || hasParentSegment(value) || value.startsWith('~'))) {
          return deny(`${toolName}: ${key} "${value}" must be relative to the search path and stay inside it`)
        }
      }
      if (toolName === 'Grep') {
        const problem = checkGrepScope(input)
        if (problem) return problem
      }
      return { behavior: 'allow', updatedInput: input }
    }

    if (WRITE_TOOLS.has(toolName)) {
      return checkWritePath(toolName, input.file_path) ?? { behavior: 'allow', updatedInput: input }
    }

    if (toolName.startsWith(GITHUB_MCP_PREFIX)) {
      return READ_ONLY_MCP_RE.test(toolName.slice(GITHUB_MCP_PREFIX.length))
        ? { behavior: 'allow', updatedInput: input }
        : deny(`${toolName} is not a read-only GitHub tool; only get_*, list_* and search_* are allowed`)
    }

    return deny(intentDir
      ? `${toolName} is not allowed while building the intent pack (read the repo, write only the intent folder)`
      : `${toolName} is not allowed: this agent is read-only (Read, Grep, Glob)`)
  }

  // Fail closed: any error while resolving paths denies the call
  return async (toolName, input) => {
    try {
      return decide(toolName, input ?? {})
    } catch (err) {
      return deny(`${toolName}: ${(err as Error).message}`)
    }
  }
}
