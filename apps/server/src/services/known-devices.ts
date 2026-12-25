import { getPgPool } from '../db/postgres';
import { hashSecret } from '../utils/secure-token';

import { readPurposeToken, signPurposeToken } from './session-service';

/**
 * A browser that has signed in to an account before holds a signed proof of it.
 * Its attempts are counted apart, so that a stranger's guesses cannot lock out the
 * owner. The proof ends with the password it was made for: whoever knew the former
 * one is a stranger again.
 */

const PURPOSE = 'device';
export const DEVICE_DAYS = 180;

interface Account {
  email: string;
  password_hash: string | null;
}

/** Finds the proof for an address among the request's cookies. */
export type DeviceReader = (email: string) => string | null;
export const NO_DEVICE: DeviceReader = () => null;

/** Changes with the password. */
export const passwordMark = ({ password_hash }: Pick<Account, 'password_hash'>) => hashSecret(password_hash ?? '');

/** One cookie per address, for computers that several people use. */
export const deviceName = (email: string) => `petakeu_device_${hashSecret(email).slice(0, 12)}`;

export function isKnownDevice(account: Account, read: DeviceReader): boolean {
  const token = read(account.email);
  const proof = token ? readPurposeToken(PURPOSE, token) : null;
  return proof?.subject === hashSecret(account.email) && proof.claims.mark === passwordMark(account);
}

export async function deviceProof(userId: string): Promise<{ name: string; value: string }> {
  const { rows } = await getPgPool().query<Account>('SELECT email, password_hash FROM users WHERE id = $1', [userId]);
  const value = signPurposeToken(PURPOSE, hashSecret(rows[0].email), DEVICE_DAYS * 86_400, { mark: passwordMark(rows[0]) });
  return { name: deviceName(rows[0].email), value };
}
