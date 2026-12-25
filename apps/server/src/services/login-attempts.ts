import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';

import type { PoolClient } from 'pg';

/** Wrong attempts before the next one has to wait. The wait doubles with each further one. */
export const FREE_ATTEMPTS = 5;
const FIRST_LOCK_SECONDS = 60;
const LONGEST_LOCK_SECONDS = 15 * 60;

/**
 * Counts an attempt before the password or code is checked, so that a burst of parallel
 * guesses cannot slip under the limit. Success clears the count. Returns the count so far.
 */
export async function countAttempt(key: string): Promise<number> {
  return inTransaction(async (client) => {
    // Creates or locks the row in one step: a success elsewhere may delete it at any moment.
    const { rows } = await client.query<{ failures: number; wait: number; stale: boolean }>(
      `INSERT INTO login_attempts AS a (email_hash) VALUES ($1)
       ON CONFLICT (email_hash) DO UPDATE SET email_hash = EXCLUDED.email_hash
       RETURNING a.failures, COALESCE(CEIL(EXTRACT(EPOCH FROM a.locked_until - clock_timestamp())), 0)::int AS wait,
                 a.last_failed_at < NOW() - INTERVAL '1 day' AS stale`,
      [key],
    );
    const { failures: earlier, wait, stale } = rows[0];
    if (wait > 0) {
      const minutes = Math.ceil(wait / 60);
      throw new AppError(`Terlalu banyak percobaan masuk. Coba lagi dalam ${minutes} menit`, 429, {
        code: 'LOGIN_LOCKED',
        retryAfterSeconds: wait,
      });
    }
    const failures = (stale ? 0 : earlier) + 1;
    const lock =
      failures < FREE_ATTEMPTS ? null : Math.min(FIRST_LOCK_SECONDS * 2 ** (failures - FREE_ATTEMPTS), LONGEST_LOCK_SECONDS);
    await client.query(
      `UPDATE login_attempts
          SET failures = $2, last_failed_at = NOW(), locked_until = clock_timestamp() + make_interval(secs => $3)
        WHERE email_hash = $1`,
      [key, failures, lock],
    );
    return failures;
  });
}

export async function clearAttempts(client: Pick<PoolClient, 'query'>, ...keys: string[]): Promise<void> {
  await client.query('DELETE FROM login_attempts WHERE email_hash = ANY($1::text[])', [keys]);
}
