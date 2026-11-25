import type { Dirent } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import type { BrowseResult, FolderEntry, FolderInfo } from '../../shared/types/project'

const MAX_ENTRIES = 200
const LINK_STAT_TIMEOUT_MS = 1000

/** `~` and `~/x` → home-relative; anything else unchanged. */
export function expandHome(path: string, home: string) {
  if (path === '~') return home
  // Keep a trailing separator: it means "list this folder" to `browseFolders`
  if (path.startsWith('~/')) {
    const expanded = join(home, path.slice(2))
    return path.endsWith('/') && !expanded.endsWith('/') ? `${expanded}/` : expanded
  }
  return path
}

/** Absolute, normalized, without a trailing separator (except `/`). */
function clean(path: string) {
  const out = normalize(path)
  return out.length > 1 && out.endsWith(sep) ? out.slice(0, -1) : out
}

const isDir = (path: string) => stat(path).then(s => s.isDirectory(), () => false)

/** The git dir of a work tree root candidate: `.git/`, or the `gitdir:` a worktree's `.git` file points at. */
async function gitDirOf(folder: string): Promise<string | undefined> {
  const dotGit = join(folder, '.git')
  const info = await stat(dotGit).catch(() => undefined)
  if (!info) return undefined
  if (info.isDirectory()) return dotGit
  if (!info.isFile()) return undefined
  const match = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, 'utf8').catch(() => ''))
  return match ? resolve(folder, match[1]!.trim()) : undefined
}

async function readHeadBranch(gitDir: string) {
  const head = (await readFile(join(gitDir, 'HEAD'), 'utf8').catch(() => '')).trim()
  return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1]
}

/** `origin` URL from the repository config (a worktree shares its main repo's config). */
async function readOrigin(gitDir: string) {
  const common = (await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '')).trim()
  const config = await readFile(join(common ? resolve(gitDir, common) : gitDir, 'config'), 'utf8').catch(() => '')
  let inOrigin = false
  for (const line of config.split('\n')) {
    const section = /^\s*\[(.+)\]\s*$/.exec(line)
    if (section) {
      inOrigin = /^remote\s+"origin"$/.test(section[1]!.trim())
      continue
    }
    const url = inOrigin && /^\s*url\s*=\s*(.+?)\s*$/.exec(line)
    if (url) return url[1]
  }
  return undefined
}

/**
 * What a path is: missing, a file, a plain folder, or (part of) a git work tree with its root,
 * branch and origin. Reads `.git` files only; never runs git, whose config could run commands.
 */
export async function inspectFolder(input: string): Promise<FolderInfo> {
  const path = clean(input)
  const base = { path, name: basename(path) || path }
  const info = await stat(path).catch(() => undefined)
  if (!info) return { ...base, exists: false, isDirectory: false, isRepo: false }
  if (!info.isDirectory()) return { ...base, exists: true, isDirectory: false, isRepo: false }

  for (let folder = path; ; folder = dirname(folder)) {
    const gitDir = await gitDirOf(folder)
    if (gitDir && await stat(join(gitDir, 'HEAD')).then(() => true, () => false)) {
      const [branch, remote] = await Promise.all([readHeadBranch(gitDir), readOrigin(gitDir)])
      return { ...base, exists: true, isDirectory: true, isRepo: true, root: folder, branch, remote }
    }
    if (dirname(folder) === folder) break
  }
  return { ...base, exists: true, isDirectory: true, isRepo: false }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T) {
  return Promise.race([promise, new Promise<T>(res => setTimeout(res, ms, fallback).unref?.())])
}

/**
 * Folder autocomplete for the add-project path field. A path ending in a separator lists that
 * folder; otherwise its parent, keeping names that start with the last segment (ignoring case).
 * Folders only; dot-folders only when the segment starts with `.`; unreadable folders list empty.
 */
export async function browseFolders(partialPath: string, { home }: { home: string }): Promise<BrowseResult> {
  const expanded = expandHome(partialPath.trim(), home)
  if (!isAbsolute(expanded)) throw new Error('Enter an absolute path (or start with ~)')
  const endsWithSep = expanded.endsWith('/') || expanded.endsWith(sep)
  const folder = clean(endsWithSep ? expanded : dirname(expanded))
  const filter = endsWithSep ? '' : basename(expanded).toLowerCase()

  let dirents: Dirent[]
  try {
    dirents = await readdir(folder, { withFileTypes: true })
  } catch {
    return { parentPath: folder, entries: [] }
  }

  const candidates = dirents
    .filter(d => (filter.startsWith('.') || !d.name.startsWith('.')) && d.name.toLowerCase().startsWith(filter))
    .filter(d => d.isDirectory() || d.isSymbolicLink())
    .sort((a, b) => a.name.localeCompare(b.name))

  const entries: FolderEntry[] = []
  for (const d of candidates) {
    if (entries.length >= MAX_ENTRIES) break
    const fullPath = join(folder, d.name)
    // A link to an unresponsive network share must not hold up the listing
    if (d.isSymbolicLink() && !await withTimeout(isDir(fullPath), LINK_STAT_TIMEOUT_MS, false)) continue
    const isRepo = d.isSymbolicLink() ? false : !!await gitDirOf(fullPath)
    entries.push({ name: d.name, fullPath, isRepo })
  }
  return { parentPath: folder, entries }
}
