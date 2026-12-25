import { afterEach, describe, expect, it, vi } from 'vitest';

import { assertAuthConfig, assertProductionConfig, loadEnv } from './env';
import { trustedProxies } from './trust-proxy';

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

describe('assertProductionConfig', () => {
  afterEach(() => vi.unstubAllEnvs());
  const good = {
    NODE_ENV: 'production', DATABASE_URL: 'postgres://petakeu:kuat-dan-acak@db/petakeu', STORAGE_ACCESS_KEY: 'petakeu', STORAGE_SECRET_KEY: 'juga-kuat-dan-acak',
    TRUST_PROXY: '1', RATE_LIMIT_FACTOR: '',
  };

  it.each([
    [{ STORAGE_SECRET_KEY: '' }, /must be set/],
    [{ STORAGE_SECRET_KEY: 'password123' }, /well-known/],
    [{ DATABASE_URL: 'postgres://petakeu:petakeu@db/petakeu' }, /well-known/],
    [{ DATABASE_URL: 'postgres://petakeu@db/petakeu?password=petakeu' }, /well-known/],
    [{ DATABASE_URL: '' }, /DATABASE_URL/],
    [{ TRUST_PROXY: 'true' }, /TRUST_PROXY/],
    [{ RATE_LIMIT_FACTOR: '0' }, /not allowed/],
    [{ RATE_LIMIT_FACTOR: 'banyak' }, /RATE_LIMIT_FACTOR/],
  ])('refuses %o', (change, message) => {
    expect(() => assertProductionConfig(envWith({ ...good, ...change }))).toThrow(message);
  });

  it('accepts a complete setup, and leaves development alone', () => {
    expect(() => assertProductionConfig(envWith({ ...good, DATABASE_URL: 'postgres://app:100%zebra-Kuat@db:5432/petakeu' }))).not.toThrow();
    expect(() => assertProductionConfig(envWith(good))).not.toThrow();
    expect(() => assertProductionConfig(envWith({ ...good, NODE_ENV: 'development', STORAGE_SECRET_KEY: '', DATABASE_URL: '' }))).not.toThrow();
  });

  it('reads which proxies to believe', () => {
    expect(trustedProxies({})).toBe(false);
    expect(trustedProxies({ TRUST_PROXY: '0' })).toBe(false);
    expect(trustedProxies({ TRUST_PROXY: '2' })).toBe(2);
    expect(trustedProxies({ TRUST_PROXY: 'loopback, 10.0.0.0/8' })).toEqual(['loopback', '10.0.0.0/8']);
  });
});
