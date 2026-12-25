/** From the network, for any server. */
const NETWORK = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE']);
/** From PostgreSQL: broken connections, stopping, starting, no connection free. */
const DATABASE = /^(08|57P0[1-3]|53300)/;
/** `pg` has no code for these. */
const DATABASE_CLIENT = /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

/** The database, Redis or the file storage is away: nothing is wrong with the request, and later it may work. */
export function isUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const { code, $metadata } = err as { code?: unknown; $metadata?: { httpStatusCode?: number } };
  // An answer of the file storage itself, such as 507 when its disk is full.
  if (($metadata?.httpStatusCode ?? 0) >= 500) return true;
  if (typeof code === 'string' && (NETWORK.has(code) || DATABASE.test(code))) return true;
  return DATABASE_CLIENT.test(err.message);
}
