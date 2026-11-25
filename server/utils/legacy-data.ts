import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs'

/**
 * Moves the data folder from before the rename to planbench (`.data/artifactos` → `.data/planbench`).
 * Runs only when the old folder exists and the new one is missing or empty (the dev server creates
 * it empty before plugins run), so it never overwrites data. Returns whether it moved anything.
 */
export function moveLegacyDataDir(from: string, to: string): boolean {
  if (!existsSync(from)) return false
  if (existsSync(to)) {
    if (readdirSync(to).length) return false
    rmdirSync(to)
  }
  renameSync(from, to)
  return true
}
