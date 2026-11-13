import { open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { intentDir, IntentError } from './writer'

export const MAX_INTENT_FILE_BYTES = 1024 * 1024

export class IntentFileError extends IntentError {
  constructor(message: string, readonly status: 400 | 404 | 413) {
    super(message)
    this.name = 'IntentFileError'
  }
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return Boolean(rel) && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

/** Reads one markdown file of the INTENT pack (`<repo>/intent/<slug>/<relPath>`) for the preview. */
export async function readIntentFile(repoPath: string, slug: string, relPath: string): Promise<{ path: string, content: string }> {
  let dir: string
  try {
    dir = intentDir(repoPath, slug)
  } catch (err) {
    throw new IntentFileError((err as Error).message, 400)
  }
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0') || relPath.includes('\\')
    || isAbsolute(relPath) || relPath.split('/').includes('..')) {
    throw new IntentFileError('Path must be relative to the intent folder', 400)
  }
  if (!relPath.endsWith('.md')) throw new IntentFileError('Only markdown files can be previewed', 400)

  const target = resolve(dir, relPath)
  if (!isInside(dir, target)) throw new IntentFileError('Path must be relative to the intent folder', 400)

  let real: string
  let realDir: string
  try {
    realDir = await realpath(dir)
    real = await realpath(target)
  } catch {
    throw new IntentFileError(`Not found: ${relPath}`, 404)
  }
  if (!isInside(realDir, real)) throw new IntentFileError('Path escapes the intent folder', 400)

  const handle = await open(real, 'r').catch(() => {
    throw new IntentFileError(`Not found: ${relPath}`, 404)
  })
  try {
    const st = await handle.stat()
    if (!st.isFile()) throw new IntentFileError(`Not found: ${relPath}`, 404)
    if (st.size > MAX_INTENT_FILE_BYTES) throw new IntentFileError('File is larger than 1MB', 413)
    return { path: relPath, content: await handle.readFile({ encoding: 'utf8' }) }
  } finally {
    await handle.close()
  }
}
