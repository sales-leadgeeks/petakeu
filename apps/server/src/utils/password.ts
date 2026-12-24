import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

import { AppError } from './app-error';

import type { ScryptOptions } from 'node:crypto';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 200;

/** 64 MiB and two passes, one of the settings OWASP recommends for scrypt. */
const PARAMS = { N: 65536, r: 8, p: 2 };
const KEY_LENGTH = 32;
const STORED = /^scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([\w+/=]+)\$([\w+/=]+)$/;

/** Passwords people pick when a long one is required, without their digits and symbols. */
const COMMON_WORDS = [
  'password', 'passwd', 'katasandi', 'rahasia', 'sandirahasia', 'qwerty', 'qwertyuiop', 'administrator', 'admin',
  'indonesia', 'indonesiaraya', 'merdeka', 'petakeu', 'bapenda', 'pendapatan', 'keuangan', 'welcome', 'selamatdatang',
  'letmein', 'iloveyou', 'bismillah', 'sayangku', 'abcdefghijkl', 'default', 'changeme', 'gantisaya',
];

function derive(password: string, salt: Buffer, params: typeof PARAMS): Promise<Buffer> {
  const options: ScryptOptions = { ...params, maxmem: 256 * params.N * params.r };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

function encode(salt: Buffer, key: Buffer): string {
  return `scrypt$N=${PARAMS.N},r=${PARAMS.r},p=${PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return encode(salt, await derive(password, salt, PARAMS));
}

/** Compared against when there is no account, so that the answer takes the same time. */
const NO_ACCOUNT_HASH = encode(Buffer.alloc(16), Buffer.alloc(KEY_LENGTH));

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const match = STORED.exec(stored ?? NO_ACCOUNT_HASH);
  if (!match) return false;
  const [, N, r, p, salt, expected] = match;
  const wanted = Buffer.from(expected, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) });
  return Boolean(stored) && wanted.length === actual.length && timingSafeEqual(wanted, actual);
}

/** True when the hash was made with other settings than the current ones. */
export function needsRehash(stored: string): boolean {
  const match = STORED.exec(stored);
  return !match || Number(match[1]) !== PARAMS.N || Number(match[2]) !== PARAMS.r || Number(match[3]) !== PARAMS.p;
}

/** Throws 422 with a message for the user when the password is too easy to guess. */
export function assertStrongPassword(password: string, about: { email?: string; name?: string } = {}): void {
  const reject = (message: string): never => {
    throw new AppError(message, 422, { code: 'WEAK_PASSWORD' });
  };
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH) reject(`Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter`);
  if (length > PASSWORD_MAX_LENGTH) reject(`Kata sandi maksimal ${PASSWORD_MAX_LENGTH} karakter`);

  const lower = password.toLowerCase();
  if (new Set(lower).size < 5) reject('Kata sandi terlalu sederhana. Gunakan karakter yang lebih beragam');
  if (/^\d+$/.test(lower)) reject('Kata sandi tidak boleh hanya berisi angka');
  const letters = lower.replace(/[^a-z]/g, '');
  if (COMMON_WORDS.some((word) => letters === word || letters === word + word)) {
    reject('Kata sandi terlalu umum. Gunakan gabungan beberapa kata yang tidak berkaitan');
  }
  const personal = [about.email?.split('@')[0], about.email, about.name, ...(about.name?.split(/\s+/) ?? [])]
    .map((part) => part?.toLowerCase().replace(/[^a-z]/g, '') ?? '')
    .filter((part) => part.length >= 4);
  if (personal.includes(letters)) reject('Kata sandi tidak boleh berupa nama atau email Anda');
}
