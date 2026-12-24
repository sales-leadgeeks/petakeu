import { afterEach, describe, expect, it, vi } from 'vitest';

import { assertAuthConfig, loadEnv } from './env';

const MESSAGE = /AUTH_SECRET must be set to at least 32 characters/;

function envWith(vars: Record<string, string>) {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('AUTH_SECRET', '');
  vi.stubEnv('AUTH_DISABLED', '');
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
  return loadEnv();
}

describe('assertAuthConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['production', 'development', 'test'])('refuses a missing or short secret when NODE_ENV=%s', (nodeEnv) => {
    expect(() => assertAuthConfig(envWith({ NODE_ENV: nodeEnv }))).toThrow(MESSAGE);
    expect(() => assertAuthConfig(envWith({ NODE_ENV: nodeEnv, AUTH_SECRET: 'a'.repeat(31) }))).toThrow(MESSAGE);
    const complete = { NODE_ENV: nodeEnv, AUTH_SECRET: 'a'.repeat(32), APP_PUBLIC_URL: 'https://petakeu.contoh.go.id' };
    expect(() => assertAuthConfig(envWith(complete))).not.toThrow();
  });

  it('needs the address of the web app in production', () => {
    const env = { NODE_ENV: 'production', AUTH_SECRET: 'a'.repeat(32), APP_PUBLIC_URL: '' };
    expect(() => assertAuthConfig(envWith(env))).toThrow(/APP_PUBLIC_URL/);
    expect(envWith({ APP_PUBLIC_URL: 'https://petakeu.contoh.go.id/' }).appPublicUrl).toBe('https://petakeu.contoh.go.id');
  });

  it('refuses to switch sign-in off in production, even with a secret', () => {
    expect(() =>
      assertAuthConfig(envWith({ NODE_ENV: 'production', AUTH_DISABLED: 'true', AUTH_SECRET: 'a'.repeat(32) }))
    ).toThrow(/not allowed/);
    expect(() => assertAuthConfig(envWith({ NODE_ENV: 'development', AUTH_DISABLED: 'true' }))).not.toThrow();
  });

  it('refuses a former secret that cannot be one', () => {
    const env = { AUTH_SECRET: 'a'.repeat(32) };
    expect(() => assertAuthConfig(envWith({ ...env, AUTH_SECRET_PREVIOUS: 'pendek' }))).toThrow(/AUTH_SECRET_PREVIOUS/);
    expect(() => assertAuthConfig(envWith({ ...env, AUTH_SECRET_PREVIOUS: '' }))).not.toThrow();
  });

  it('no longer implies authDisabled from a missing secret', () => {
    expect(envWith({}).authDisabled).toBe(false);
    expect(envWith({ AUTH_DISABLED: 'true' }).authDisabled).toBe(true);
  });
});
