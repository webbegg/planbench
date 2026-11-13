/** $fetch for our own /api routes, carrying the CSRF header the server middleware requires. */
export const api = $fetch.create({
  headers: { [CSRF_HEADER]: '1' }
})
