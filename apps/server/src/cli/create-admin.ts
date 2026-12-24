import 'dotenv/config';

import { shutdownPg, getPgPool } from '../db/postgres';
import { createInviteLink, createResetLink, inTransaction, normaliseEmail } from '../services/account-service';
import { logAudit } from '../services/audit-service';

/**
 * Makes the first administrator, or gives one back access:
 *
 *   pnpm --filter @petakeu/server create-admin --email nama@instansi.go.id --name "Nama Lengkap"
 *
 * Prints a one-time link to choose a password. No password is ever typed here,
 * so none ends up in shell history or logs.
 */

const CLI_ACTOR = 'system:cli';

function readOption(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index > 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value.trim() : undefined;
}

export async function adminLink(emailInput: string, name: string): Promise<{ link: string; existing: boolean }> {
  const email = normaliseEmail(emailInput);
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users SET role = 'admin', disabled_at = NULL, updated_at = NOW() WHERE email = $1 RETURNING id::text AS id`,
      [email],
    );
    return rows[0]
      ? { link: await createResetLink(client, rows[0].id, CLI_ACTOR), existing: true }
      : { link: await createInviteLink(client, { email, name, role: 'admin', regionIds: [] }, CLI_ACTOR), existing: false };
  });
}

async function main(): Promise<void> {
  const email = readOption('email');
  const name = readOption('name') ?? '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2) {
    throw new Error('Usage: create-admin --email nama@instansi.go.id --name "Nama Lengkap"');
  }
  await getPgPool().query('SELECT 1 FROM users LIMIT 1').catch(() => {
    throw new Error('The accounts table is missing. Start the server once, or run "pnpm migrate", first');
  });
  const { link, existing } = await adminLink(email, name);
  await logAudit({
    event: 'auth.admin_link_created',
    action: 'create',
    endpoint: 'cli:create-admin',
    method: 'CLI',
    user_id: CLI_ACTOR,
    resource: 'users',
    details: { existing },
  });
  process.stdout.write(
    `${existing ? 'This account is an administrator. Choose a new password here (valid 1 hour):' : 'Open this link to finish the administrator account (valid 7 days):'}\n\n${link}\n\n` +
      'Anyone with the link can take over the account. Do not share it.\n',
  );
}

if (require.main === module) {
  main()
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    })
    .finally(() => shutdownPg());
}
