import { logger } from '../utils/logger';

import { inTransaction } from './transaction';

export const APPLICATION_ROLE = 'petakeu_app';

/**
 * The role with which `api` and `worker` connect in production. It works with
 * rows: it cannot change tables, switch off the triggers that keep the audit
 * trail, or run programs on the database server, all of which the owner can.
 * Whoever prepares the database is the owner, and repeats this for every version,
 * so new tables are included. Without a password there is no such role, as in
 * development.
 */
export async function ensureApplicationRole(password = process.env.APP_DATABASE_PASSWORD): Promise<void> {
  if (!password) return;
  await inTransaction(async (client) => {
    // Two that prepare at once must not both create it.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('petakeu:application-role'))");
    const { rows } = await client.query<{ known: boolean; login: string; database: string }>(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS known, quote_literal($2::text) AS login, quote_ident(current_database()) AS database`,
      [APPLICATION_ROLE, password],
    );
    const [{ known, login, database }] = rows;
    // No statement that defines a role takes parameters; PostgreSQL itself has quoted these.
    await client.query(`${known ? 'ALTER' : 'CREATE'} ROLE ${APPLICATION_ROLE} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${login}`);
    await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${APPLICATION_ROLE}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${APPLICATION_ROLE}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APPLICATION_ROLE}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APPLICATION_ROLE}`);
    // Which migrations have run is not for the application to say.
    await client.query(`REVOKE INSERT, UPDATE, DELETE ON _migrations FROM ${APPLICATION_ROLE}`);
  });
  logger.info('[database] The role of the application has its rights');
}
