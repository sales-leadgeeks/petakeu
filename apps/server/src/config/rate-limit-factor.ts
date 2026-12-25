/** `RATE_LIMIT_FACTOR` multiplies every limit; 0 switches them off, as in automated tests. */
export function rateLimitFactor(env: NodeJS.ProcessEnv = process.env): number {
  const text = env.RATE_LIMIT_FACTOR?.trim();
  if (!text) return env.NODE_ENV === 'test' ? 0 : 1;
  const factor = Number(text);
  if (!Number.isFinite(factor) || factor < 0) throw new Error('RATE_LIMIT_FACTOR must be a number of 0 or more');
  return factor;
}
