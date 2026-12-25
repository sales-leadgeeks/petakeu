import type { PoolClient } from 'pg';

/**
 * Held while figures are saved or published, until the transaction ends. Two files
 * cannot both find a figure missing and then both write it, and publishing one
 * upload cannot miss that another is just replacing its figures.
 */
export async function lockSavedFigures(client: Pick<PoolClient, 'query'>): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('petakeu:save-payments'))");
}
