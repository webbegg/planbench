export const MISSING_API_KEY_MESSAGE = 'AI is not configured: set ANTHROPIC_API_KEY in the server environment and restart.'

/** Returns why AI routes cannot run (route answers 503 with it), or undefined when configured. */
export function aiConfigProblem(env: Record<string, string | undefined> = process.env) {
  return env.ANTHROPIC_API_KEY ? undefined : MISSING_API_KEY_MESSAGE
}
