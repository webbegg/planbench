import { basename, dirname, join } from 'node:path'

/** On start, moves notebooks saved under the old `artifactos` name to the `planbench` storage folder. */
export default defineNitroPlugin(() => {
  const base = (useStorage().getMount('planbench:').driver.options as { base?: string } | undefined)?.base
  if (!base || basename(base) !== 'planbench') return
  const legacy = join(dirname(base), 'artifactos')
  if (moveLegacyDataDir(legacy, base)) console.info(`[planbench] Moved saved data from ${legacy} to ${base}`)
})
