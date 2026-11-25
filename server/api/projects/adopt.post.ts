/** Moves notebooks made before projects into their repo's `.scratch/` (idempotent). */
export default defineEventHandler(() => withStoreErrors(() => useNotebookStore().adoptLegacyNotebooks()))
