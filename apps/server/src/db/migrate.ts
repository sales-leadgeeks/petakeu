import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { getPgPool } from './postgres';

import type { PoolClient } from 'pg';

/** Any number that nothing else in this database locks. */
const MIGRATION_LOCK = 7_383_510;
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

async function getMigrationFiles(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /^\d+_.+\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

/**
 * A new image of PostgreSQL can come with a system that sorts text in another way.
 * Indexes made before then no longer find everything, and let duplicates in.
 */
async function renewIndexes(client: PoolClient): Promise<void> {
  const { rows: [{ name, outdated }] } = await client.query<{ name: string; outdated: boolean }>(
    `SELECT quote_ident(datname) AS name, datcollversion IS DISTINCT FROM pg_database_collation_actual_version(oid) AS outdated
       FROM pg_database WHERE datname = current_database()`,
  );
  if (!outdated) return;
  console.log('[migrate] This system sorts text in another way than the one before: making all indexes anew');
  const commands = [`REINDEX DATABASE ${name}`, `ALTER DATABASE ${name} REFRESH COLLATION VERSION`];
  try {
    for (const command of commands) await client.query(command);
  } catch (error) {
    // Only the owner of a database may. It worked with these indexes until now, so it can wait for a person.
    if ((error as { code?: string }).code !== '42501') throw error;
    console.warn(`[migrate] WARNING: this account may not do that. Until the owner of the database runs "${commands.join('; ')}", some rows may not be found`);
  }
}

export async function runMigrations(): Promise<void> {
  const pool = getPgPool();
  const client = await pool.connect();
  // RAISE WARNING is how a migration tells the operator about data that needs attention.
  const onNotice = (notice: { severity?: string; message?: string }) => {
    if (notice.severity === 'WARNING') console.warn(`[migrate] WARNING: ${notice.message}`);
  };
  client.on('notice', onNotice);
  try {
    // Two servers that start together must not run the same file. The second waits, then finds nothing to do.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await renewIndexes(client);
    // Create migrations tracking table
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    let known = 0;
    for (const file of await getMigrationFiles()) {
      const { rows } = await client.query(
        'SELECT name FROM _migrations WHERE name = $1',
        [file]
      );
      if (rows.length > 0) {
        known += 1;
        continue;
      }

      const filePath = path.join(MIGRATIONS_DIR, file);
      const sql = await readFile(filePath, 'utf8');

      console.log(`[migrate] Applying: ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations(name) VALUES($1)', [file]);
        await client.query('COMMIT');
        console.log(`[migrate] Applied: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration failed for ${file}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
      }
    }
    console.log(`[migrate] The database is up to date; ${known} migrations were there already`);
  } finally {
    client.off('notice', onNotice);
    // A connection that broke has given up its lock already.
    const unlocked = await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).then(() => undefined, (error: Error) => error);
    client.release(unlocked);
  }
}

/** Files that this version needs and the database does not have yet. */
export async function pendingMigrations(): Promise<string[]> {
  const { rows } = await getPgPool().query<{ tracked: boolean }>("SELECT to_regclass('_migrations') IS NOT NULL AS tracked");
  const applied = rows[0].tracked ? await getPgPool().query<{ name: string }>('SELECT name FROM _migrations') : { rows: [] };
  const names = new Set(applied.rows.map((row) => row.name));
  return (await getMigrationFiles()).filter((file) => !names.has(file));
}
