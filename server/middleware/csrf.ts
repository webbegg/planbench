export default defineEventHandler((event) => {
  const { allowedHosts } = useRuntimeConfig(event)
  const reason = csrfRejection({
    method: event.method,
    path: event.path,
    host: getRequestHeader(event, 'host'),
    origin: getRequestHeader(event, 'origin'),
    header: getRequestHeader(event, CSRF_HEADER),
    extraAllowedHosts: allowedHosts ? allowedHosts.split(',').map(h => h.trim()).filter(Boolean) : []
  })
  if (reason) {
    throw createError({ status: 403, message: `Forbidden: ${reason}` })
  }
})
