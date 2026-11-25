import { homedir } from 'node:os'
import { join } from 'node:path'
import { createCloneJobs, type CloneJobs } from '../projects/clone-jobs'

let cloneJobs: CloneJobs | undefined

/** Background clones started from the add-project modal. */
export function useCloneJobs() {
  cloneJobs ??= createCloneJobs()
  return cloneJobs
}

/**
 * Folder browsing/inspection lists folder names on this machine. `NUXT_PROJECTS_BROWSE`: `auto`
 * (default) allows it only while the app is reachable from loopback alone (no NUXT_ALLOWED_HOSTS).
 */
export function canBrowseFolders() {
  const { projects, allowedHosts } = useRuntimeConfig()
  const mode = String(projects.browse || 'auto')
  if (mode === 'on') return true
  if (mode === 'off') return false
  return !String(allowedHosts || '').trim()
}

export function requireFolderBrowsing() {
  if (!canBrowseFolders()) throw createError({ status: 403, message: 'Folder browsing is off while the app is reachable from other hosts (NUXT_PROJECTS_BROWSE=on enables it)' })
}

export function cloneRootDir() {
  return useRuntimeConfig().projects.cloneRoot || join(homedir(), '.artifactos', 'repos')
}
