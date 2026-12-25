import { getPgPool } from '../db/postgres';

import { notify } from './notification-service';

/** One a night; a run that needs two more tries is still in time. */
const LATEST_HOURS = 26;

/**
 * Tells administrators when backups have stopped, or never began. Nobody looks
 * at the log of a container every day, and the alerts of Prometheus are an
 * option. Only in production: elsewhere nothing makes backups.
 */
export async function warnAboutMissingBackup(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return;
  const { rows: [{ last, late, today }] } = await getPgPool().query<{ last: string | null; late: boolean | null; today: string }>(
    `SELECT to_char(last AT TIME ZONE 'Asia/Jakarta', 'DD-MM-YYYY HH24.MI') AS last, COALESCE(last, since) < NOW() - make_interval(hours => $1) AS late,
            to_char(NOW() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS today
       FROM (SELECT (SELECT MAX(finished_at) FROM backup_runs WHERE ok) AS last, (SELECT MIN(created_at) FROM users) AS since) x`,
    [LATEST_HOURS],
  );
  if (!late) return;
  await notify(getPgPool(), { roles: ['admin'] }, {
    kind: 'backup', title: 'Pencadangan tidak berjalan',
    body: `${last ? `Cadangan terakhir yang berhasil dibuat pada ${last} WIB.` : 'Belum pernah ada cadangan yang berhasil.'} Bila server rusak sekarang, data sesudahnya hilang. Mintalah pengelola server memeriksa log kontainer "backup".`,
    dedupeKey: `backup:${today}`,
  });
}
