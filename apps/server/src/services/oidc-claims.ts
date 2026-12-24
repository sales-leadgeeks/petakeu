import type { OidcConfig } from '../config/oidc';
import type { AccountRole } from '../types/auth';

/** What a provider says about someone, turned into what Petakeu needs. No database, no network. */

export type Claims = Record<string, unknown>;

const RANK: Record<AccountRole, number> = { viewer: 0, operator: 1, admin: 2 };

/** Follows a dotted path such as `realm_access.roles`; a claim whose name has dots in it wins. */
function claimAt(claims: Claims, path: string): unknown {
  if (path in claims) return claims[path];
  return path.split('.').reduce<unknown>(
    (value, key) => (value && typeof value === 'object' ? (value as Claims)[key] : undefined),
    claims,
  );
}

/** Providers send one value as text and several as a list. */
function values(claims: Claims, path: string): string[] {
  const value = claimAt(claims, path);
  const list = Array.isArray(value) ? value : [value];
  return list.filter((item) => typeof item === 'string' || typeof item === 'number').map((item) => String(item).trim()).filter(Boolean);
}

/** The highest role any of the values maps to. `undefined`: the provider does not decide roles. `null`: no access. */
export function roleFrom(claims: Claims, config: OidcConfig): AccountRole | null | undefined {
  if (!config.roleClaim) return undefined;
  const roles = values(claims, config.roleClaim).flatMap((value) => config.roleMap.get(value) ?? []);
  return roles.sort((a, b) => RANK[b] - RANK[a])[0] ?? config.defaultRole;
}

/** BPS codes without dots, or `all`. `undefined`: the provider does not decide regions. */
export function regionCodesFrom(claims: Claims, config: OidcConfig): string[] | 'all' | undefined {
  if (!config.regionClaim) return undefined;
  const codes = values(claims, config.regionClaim).flatMap((value) => value.split(/[\s,;]+/)).filter(Boolean);
  if (codes.includes('*')) return 'all';
  return [...new Set(codes.map((code) => code.replaceAll('.', '')))];
}

/** The address, only when the provider vouches for it. */
export function provenEmail(claims: Claims, config: OidcConfig): string | null {
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  // Some providers send the text "true".
  return config.trustEmail || String(claims.email_verified) === 'true' ? email : null;
}

export function isAllowedDomain(email: string, config: OidcConfig): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return config.allowedDomains === null || config.allowedDomains.includes(domain);
}

export function displayName(claims: Claims, email: string): string {
  const candidates = [claims.name, [claims.given_name, claims.family_name].filter(Boolean).join(' '), claims.preferred_username];
  const name = candidates
    .map((value) => (typeof value === 'string' ? value.replace(/\p{C}/gu, '').trim() : ''))
    .find((value) => value.length >= 2 && value.toLowerCase() !== 'sistem');
  return (name ?? email.slice(0, email.indexOf('@')).padEnd(2, '.')).slice(0, 120);
}

/** `mfa` in `amr` is the standard's way to say that more than a password was shown (RFC 8176). */
export function provedSecondFactor(claims: Claims, config: OidcConfig): boolean {
  return config.trustSecondFactor || (Array.isArray(claims.amr) && claims.amr.includes('mfa'));
}
