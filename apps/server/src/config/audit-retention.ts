/** The database refuses to remove anything younger; see migration 029. */
const MIN_DAYS = 365;

/** `AUDIT_RETENTION_DAYS`: after how many days entries of the audit trail are removed. Unset: never. */
export function auditRetentionDays(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = env.AUDIT_RETENTION_DAYS?.trim();
  if (!value) return null;
  const days = Number(value);
  if (!Number.isInteger(days) || days < MIN_DAYS) throw new Error(`AUDIT_RETENTION_DAYS must be a whole number of days, at least ${MIN_DAYS}`);
  return days;
}
