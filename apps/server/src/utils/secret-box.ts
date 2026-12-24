import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { loadEnv } from '../config/env';

/** Encrypts secrets that must be read again, so that a copy of the database does not reveal them. */

const deriveKey = (secret: string, purpose: string) => Buffer.from(hkdfSync('sha256', secret, 'petakeu', purpose, 32));

function currentSecret(): string {
  const { authSecret } = loadEnv();
  if (!authSecret) throw new Error('AUTH_SECRET is not set');
  return authSecret;
}

export function seal(purpose: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(currentSecret(), purpose), iv);
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), sealed].map((part) => part.toString('base64url')).join('.');
}

function open(secret: string, purpose: string, box: string): string | null {
  try {
    const [iv, tag, sealed] = box.split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, purpose), iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Null when it was sealed with an AUTH_SECRET that is gone, or has been changed. */
export function unseal(purpose: string, box: string): string | null {
  const { authSecretPrevious } = loadEnv();
  return open(currentSecret(), purpose, box) ?? (authSecretPrevious ? open(authSecretPrevious, purpose, box) : null);
}

/** The same content under the current secret; null when nothing needs to or can be done. */
export function reseal(purpose: string, box: string): string | null {
  if (open(currentSecret(), purpose, box) !== null) return null;
  const text = unseal(purpose, box);
  return text === null ? null : seal(purpose, text);
}
