import { describe, expect, it } from 'vitest';

import { loadOidcConfig } from '../config/oidc';

import { displayName, isAllowedDomain, provedSecondFactor, provenEmail, regionCodesFrom, roleFrom } from './oidc-claims';

const BASE = {
  OIDC_ISSUER_URL: 'https://sso.contoh.go.id/realms/pemprov', OIDC_CLIENT_ID: 'petakeu', OIDC_CLIENT_SECRET: 'x', OIDC_ALLOWED_DOMAINS: 'contoh.go.id',
};
const config = (vars: Record<string, string> = {}) => loadOidcConfig({ ...BASE, ...vars })!;

describe('identity provider settings', () => {
  it('are optional as a whole, but not in part', () => {
    expect(loadOidcConfig({})).toBeNull();
    for (const name of ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_ALLOWED_DOMAINS']) {
      expect(() => config({ [name]: '' })).toThrow(name);
    }
  });

  it.each([
    [{ OIDC_ISSUER_URL: 'sso' }, /not a valid/],
    [{ OIDC_ISSUER_URL: 'http://sso.contoh.go.id', NODE_ENV: 'production' }, /https/],
    [{ OIDC_DEFAULT_ROLE: 'admin' }, /OIDC_DEFAULT_ROLE/],
    [{ OIDC_ROLE_CLAIM: 'groups' }, /belong together/],
    [{ OIDC_ROLE_CLAIM: 'groups', OIDC_ROLE_MAP: 'a=admin' }, /must be JSON/],
    [{ OIDC_ROLE_CLAIM: 'groups', OIDC_ROLE_MAP: '{"a":"bos"}' }, /"a" must map/],
    [{ OIDC_SESSION_HOURS: '0' }, /OIDC_SESSION_HOURS/],
  ])('refuse %o', (vars, message) => {
    expect(() => config(vars as Record<string, string>)).toThrow(message);
  });
});

describe('claims of an identity provider', () => {
  const mapped = config({
    OIDC_ROLE_CLAIM: 'realm_access.roles',
    OIDC_ROLE_MAP: '{"petakeu-op":"operator","cn=admins,ou=petakeu":"admin"}',
    OIDC_REGION_CLAIM: 'wilayah',
  });

  it('give the highest mapped role, else the default, else none', () => {
    const roles = (...values: unknown[]) => ({ realm_access: { roles: values } });
    expect(roleFrom(roles('petakeu-op', 'cn=admins,ou=petakeu', 'lain'), mapped)).toBe('admin');
    expect(roleFrom(roles('petakeu-op'), mapped)).toBe('operator');
    // Unless the agency says so, belonging to it is not enough to see its figures.
    expect(roleFrom(roles('lain'), mapped)).toBeNull();
    expect(roleFrom({}, mapped)).toBeNull();
    expect(roleFrom({}, { ...mapped, defaultRole: 'viewer' })).toBe('viewer');
    expect(roleFrom(roles('petakeu-op'), config())).toBeUndefined();
    expect(roleFrom({ 'https://contoh/roles': 'staf' }, config({ OIDC_ROLE_CLAIM: 'https://contoh/roles', OIDC_ROLE_MAP: '{"staf":"operator"}' }))).toBe('operator');
  });

  it('give regions as BPS codes in any usual spelling', () => {
    expect(regionCodesFrom({ wilayah: ['32.73', 3273, '35'] }, mapped)).toEqual(['3273', '35']);
    expect(regionCodesFrom({ wilayah: '3273, 3204' }, mapped)).toEqual(['3273', '3204']);
    expect(regionCodesFrom({ wilayah: '*' }, mapped)).toBe('all');
    expect(regionCodesFrom({}, mapped)).toEqual([]);
    expect(regionCodesFrom({ wilayah: '3273' }, config())).toBeUndefined();
  });

  it('prove an address only when the provider says so, or is trusted to', () => {
    const claims = { email: ' Ani@Contoh.go.id ' };
    expect(provenEmail(claims, config())).toBeNull();
    expect(provenEmail({ ...claims, email_verified: false }, config())).toBeNull();
    expect(provenEmail({ ...claims, email_verified: 'true' }, config())).toBe('ani@contoh.go.id');
    expect(provenEmail(claims, config({ OIDC_TRUST_EMAIL: 'true' }))).toBe('ani@contoh.go.id');
    expect(provenEmail({ email: 'ani', email_verified: true }, config())).toBeNull();
    expect(isAllowedDomain('ani@contoh.go.id', config())).toBe(true);
    expect(isAllowedDomain('ani@jahat-contoh.go.id', config())).toBe(false);
    expect(isAllowedDomain('ani@contoh.go.id@jahat.example', config())).toBe(false);
    expect(isAllowedDomain('ani@mana.saja', config({ OIDC_ALLOWED_DOMAINS: '*' }))).toBe(true);
  });

  it('give a usable name and the second factor', () => {
    expect(displayName({ name: 'Ani\u0000 Rahayu' }, 'ani@contoh.go.id')).toBe('Ani Rahayu');
    expect(displayName({ given_name: 'Ani', family_name: 'Rahayu' }, 'ani@contoh.go.id')).toBe('Ani Rahayu');
    expect(displayName({ name: 'Sistem', preferred_username: 'x' }, 'ani@contoh.go.id')).toBe('ani');
    expect(displayName({}, 'a@contoh.go.id')).toBe('a.');
    expect(provedSecondFactor({ amr: ['pwd', 'mfa'] }, config())).toBe(true);
    expect(provedSecondFactor({ amr: ['pwd'] }, config())).toBe(false);
    expect(provedSecondFactor({}, config({ OIDC_TRUST_SECOND_FACTOR: 'true' }))).toBe(true);
  });
});
