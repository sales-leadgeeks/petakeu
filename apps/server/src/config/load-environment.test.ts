import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readSecretFiles } from './load-environment';

describe('secrets from files', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'petakeu-secrets-'));
  const file = (name: string, content: string) => {
    writeFileSync(path.join(dir, name), content);
    return path.join(dir, name);
  };

  it('stand for the settings they are named after, without the line end of an editor', () => {
    const env: NodeJS.ProcessEnv = { AUTH_SECRET_FILE: file('auth', 'rahasia panjang\n'), SMTP_PASS_FILE: file('smtp', '\n'), SMTP_PASS: '' };
    readSecretFiles(env);
    expect(env.AUTH_SECRET).toBe('rahasia panjang');
    expect(env.SMTP_PASS).toBe('');
  });

  it('put the database password into the address, whatever characters it has', () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: 'postgresql://petakeu@postgres:5432/petakeu', DATABASE_PASSWORD_FILE: file('db', 'a/b@c:d%e#f') };
    readSecretFiles(env);
    expect(decodeURIComponent(new URL(env.DATABASE_URL!).password)).toBe('a/b@c:d%e#f');
    expect(new URL(env.DATABASE_URL!).host).toBe('postgres:5432');
  });

  it('are refused when it is not clear which value counts, or when they are missing', () => {
    expect(() => readSecretFiles({ AUTH_SECRET: 'x', AUTH_SECRET_FILE: file('two', 'y') })).toThrow(/either AUTH_SECRET or AUTH_SECRET_FILE/);
    expect(() => readSecretFiles({ DATABASE_URL: 'postgresql://a:b@c/d', DATABASE_PASSWORD: 'x' })).toThrow(/not both/);
    expect(() => readSecretFiles({ AUTH_SECRET_FILE: path.join(dir, 'gone') })).toThrow(/AUTH_SECRET_FILE cannot be read: ENOENT/);
  });
});
