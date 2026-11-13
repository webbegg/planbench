/** Best-effort human message from a $fetch / H3 error. */
export function errorMessage(error: unknown): string {
  const e = error as { data?: { message?: string }, message?: string }
  return e?.data?.message || e?.message || 'Unexpected error'
}
