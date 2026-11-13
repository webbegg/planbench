export default defineEventHandler((event) => {
  const reason = csrfRejection({
    method: event.method,
    path: event.path,
    host: getRequestHeader(event, 'host'),
    origin: getRequestHeader(event, 'origin'),
    header: getRequestHeader(event, CSRF_HEADER)
  })
  if (reason) {
    throw createError({ status: 403, message: `Forbidden: ${reason}` })
  }
})
