import '../config/load-environment';

import { shutdownPg, getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { createInviteLink, createResetLink, normaliseEmail } from '../services/account-service';
import { logAudit } from '../services/audit-service';
import { resetTwoFactor } from '../services/two-factor-service';

/**
 * Makes the first administrator, or gives one back access:
 *
 *   pnpm --filter @petakeu/server create-admin --email nama@instansi.go.id --name "Nama Lengkap"
 *
 * Add --reset-two-factor for an administrator who lost both the authenticator
 * app and the recovery codes.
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

export async function adminLink(emailInput: string, name: string): Promise<{ link: string; userId: string | null; disconnected: boolean }> {
  const email = normaliseEmail(emailInput);
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE users SET role = 'admin', disabled_at = NULL, updated_at = NOW() WHERE email = $1 RETURNING id::text AS id`,
      [email],
    );
    if (rows[0]) {
      // For the day on which the identity provider does not answer: a password counts only for accounts that are not connected to it.
      const { rowCount } = await client.query('DELETE FROM user_identities WHERE user_id = $1', [rows[0].id]);
      return { link: await createResetLink(client, rows[0].id, CLI_ACTOR), userId: rows[0].id, disconnected: Boolean(rowCount) };
    }
    return { link: await createInviteLink(client, { email, name, role: 'admin', regionIds: [] }, CLI_ACTOR), userId: null, disconnected: false };
  });
}

async function main(): Promise<void> {
  const email = readOption('email');
  const name = readOption('name') ?? '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2) {
    throw new Error('Usage: create-admin --email nama@instansi.go.id --name "Nama Lengkap" [--reset-two-factor]');
  }
  await getPgPool().query('SELECT 1 FROM users LIMIT 1').catch(() => {
    throw new Error('The accounts table is missing. Start the server once, or run "pnpm migrate", first');
  });
  const { link, userId, disconnected } = await adminLink(email, name);
  const existing = userId !== null;
  const secondFactorReset = existing && process.argv.includes('--reset-two-factor');
  if (secondFactorReset) await resetTwoFactor(userId);
  await logAudit({
    event: 'auth.admin_link_created',
    action: 'create',
    endpoint: 'cli:create-admin',
    method: 'CLI',
    user_id: CLI_ACTOR,
    resource: 'users',
    details: { existing, secondFactorReset, disconnected },
  });
  process.stdout.write(
    `${existing ? 'This account is an administrator. Choose a new password here (valid 1 hour):' : 'Open this link to finish the administrator account (valid 7 days):'}\n\n${link}\n\n` +
      `${disconnected ? 'It is no longer connected to the identity provider. Signing in there connects it again, and its password then ends.\n' : ''}` +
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
