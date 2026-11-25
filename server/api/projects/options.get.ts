import { homedir } from 'node:os'
import type { ProjectsOptions } from '../../../shared/types/project'

/** What the add-project modal needs to know about this server. */
export default defineEventHandler((): ProjectsOptions => {
  const canBrowse = canBrowseFolders()
  return { cloneRoot: cloneRootDir(), home: canBrowse ? homedir() : '', canBrowse }
})
