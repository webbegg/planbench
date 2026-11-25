/** Which AI auth mode is active, so the UI can hide what does not work (e.g. inline completions). */
export default defineEventHandler(() => {
  const { auth, completions, reason } = aiAuth()
  return reason ? { auth, completions, reason } : { auth, completions }
})
