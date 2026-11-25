export default defineEventHandler(async () => {
  const notebooks = await useNotebookStore().list()
  // The list view doesn't need the documents
  return notebooks.map(({ doc: _doc, ...rest }) => rest)
})
