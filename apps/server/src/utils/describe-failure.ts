/** What an error says, in one line, for the administrator who looks into it. */
export function describeFailure(error: unknown): string {
  const { name = 'Error', message = String(error), code } = error as { name?: string; message?: string; code?: unknown };
  // A refused connection has no message of its own, only the ones it collected.
  const text = message || (error as { errors?: Array<{ message?: string }> }).errors?.[0]?.message || 'tanpa keterangan';
  return [typeof code === 'string' && !text.includes(code) ? code : null, name === 'Error' ? null : name, text].filter(Boolean).join(': ').replace(/\s+/g, ' ').slice(0, 500);
}
