import { describe, expect, it } from 'vitest';

import { assertStrongPassword, hashPassword, needsRehash, verifyPassword } from './password';

// Hashing is slow on purpose, and slower still next to other test files.
describe('password hashing', { timeout: 30_000 }, () => {
  it('accepts the right password only, with a new salt each time', async () => {
    const [first, second] = await Promise.all([hashPassword('kuda batu tangga'), hashPassword('kuda batu tangga')]);
    expect(first).not.toBe(second);
    expect(first).not.toContain('kuda');
    expect(await verifyPassword('kuda batu tangga', first)).toBe(true);
    expect(await verifyPassword('kuda batu tanggA', first)).toBe(false);
    expect(needsRehash(first)).toBe(false);
  });

  it('never accepts anything when there is no stored password', async () => {
    expect(await verifyPassword('', null)).toBe(false);
    expect(await verifyPassword('apa saja', undefined)).toBe(false);
    expect(await verifyPassword('apa saja', 'not a hash')).toBe(false);
  });

  it('does as much work without an account as with one', async () => {
    const stored = await hashPassword('kuda batu tangga');
    // Processor time, so that a busy machine does not matter.
    const work = async (hash: string | null) => {
      const start = process.cpuUsage();
      for (let i = 0; i < 3; i += 1) await verifyPassword('salah sekali', hash);
      return process.cpuUsage(start).user;
    };
    const ratio = (await work(null)) / (await work(stored));
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it('asks for a new hash when the settings were weaker', () => {
    expect(needsRehash('scrypt$N=16384,r=8,p=1$AAAA$AAAA')).toBe(true);
  });
});

describe('password rules', () => {
  const about = { email: 'siti.rahma@contoh.go.id', name: 'Siti Rahmawati' };

  it.each([
    ['Pendek1!', /minimal 12/],
    ['a'.repeat(201), /maksimal 200/],
    ['ababababababab', /terlalu sederhana/],
    ['198501012010', /hanya berisi angka/],
    ['Password12345!', /terlalu umum/],
    ['Katasandi2026', /terlalu umum/],
    ['Petakeu-2026!!', /terlalu umum/],
    ['P@ssw0rd2026!', /terlalu umum/],
    ['Jakarta12345!', /terlalu umum/],
    ['2026-Surab4ya-2026', /terlalu umum/],
    ['KudusKudus2026', /terlalu umum/],
    ['1qaz2wsx3edc', /terlalu umum/],
    ['abc123abc123', /mengulang/],
    ['Siti.Rahma12345', /nama atau email/],
    ['sitirahmawati99', /nama atau email/],
  ])('refuses %s', (password, message) => {
    expect(() => assertStrongPassword(password, about)).toThrow(message);
  });

  it.each(['kuda batu tangga', 'Tr0mbon-senja-lumut', 'пароль длинный 12', 'kopi panas di Solo', 'Kudus-gerimis-2026'])('accepts %s', (password) => {
    expect(() => assertStrongPassword(password, about)).not.toThrow();
  });
});
