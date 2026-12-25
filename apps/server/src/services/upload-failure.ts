import { reportSystemFailure } from './notification-service';

import type { Queryable } from '../types/database';

export const UPLOAD_SYSTEM_FAILURE = 'Berkas belum dapat dibaca karena gangguan sistem. Admin sudah diberi tahu dan dapat mencobanya lagi, atau unggah ulang nanti.';

/**
 * Ends an upload that could not be read. `systemFailure` says what broke, for
 * the administrator; without it the file itself was the problem.
 */
export async function failUpload(db: Queryable, uploadId: string, message: string, systemFailure: string | null): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE uploads SET status = 'failed', errors = $2, error_count = 1, system_failure = $3, updated_at = NOW()
      WHERE id = $1 AND status IN ('queued', 'processing', 'parsing')`,
    [uploadId, JSON.stringify([{ row: 0, column: 'file', message }]), systemFailure],
  );
  if (rowCount === 1 && systemFailure) await reportSystemFailure(db);
}
