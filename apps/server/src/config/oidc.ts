import { envFlag } from './env-flag';

import type { AccountRole } from '../types/auth';

/** Sign-in through one OpenID Connect provider, from `OIDC_*` variables. */
export interface OidcConfig {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  /** On the button: "Masuk dengan …". */
  label: string;
  scopes: string;
  /** Null: any domain (`*`). */
  allowedDomains: readonly string[] | null;
  /** The provider's addresses are proven although it does not say so with `email_verified`. */
  trustEmail: boolean;
  /** Everyone who comes through the provider has shown a second factor there. */
  trustSecondFactor: boolean;
  /** For people without a mapped role; null refuses them. */
  defaultRole: 'viewer' | null;
  /** When set, the provider decides the role at every sign-in. */
  roleClaim: string | null;
  roleMap: ReadonlyMap<string, AccountRole>;
  /** When set, the provider decides the regions (BPS codes, or `*`) at every sign-in. */
  regionClaim: string | null;
  /** People who have come through the provider may use a password as well. */
  allowPasswords: boolean;
  /** The provider is asked again after this long, so that people who left lose access. */
  sessionHours: number;
}

const ROLES: readonly string[] = ['viewer', 'operator', 'admin'];

function parseRoleMap(text: string | undefined): Map<string, AccountRole> {
  if (!text) return new Map();
  let entries: [string, unknown][];
  try {
    entries = Object.entries(JSON.parse(text) as Record<string, unknown>);
  } catch {
    throw new Error('OIDC_ROLE_MAP must be JSON, for example {"petakeu-admin":"admin","petakeu-operator":"operator"}');
  }
  for (const [value, role] of entries) {
    if (!ROLES.includes(String(role))) throw new Error(`OIDC_ROLE_MAP: "${value}" must map to one of ${ROLES.join(', ')}`);
  }
  return new Map(entries as [string, AccountRole][]);
}

/** Null when no provider is set up. Throws on a setup that is incomplete or unsafe. */
export function loadOidcConfig(env: NodeJS.ProcessEnv = process.env): OidcConfig | null {
  const value = (name: string) => env[name]?.trim() || undefined;
  const required = (name: string) => {
    const found = value(name);
    if (!found) throw new Error(`${name} is required when OIDC_ISSUER_URL is set`);
    return found;
  };
  const issuerText = value('OIDC_ISSUER_URL');
  if (!issuerText) return null;
  if (!URL.canParse(issuerText)) throw new Error('OIDC_ISSUER_URL is not a valid address');
  const issuer = new URL(issuerText);
  if (issuer.protocol !== 'https:' && (env.NODE_ENV === 'production' || issuer.protocol !== 'http:')) {
    throw new Error('OIDC_ISSUER_URL must start with https://');
  }

  // Without this, everyone with an account at a public provider would get in.
  const domains = required('OIDC_ALLOWED_DOMAINS').split(',').map((domain) => domain.trim().toLowerCase()).filter(Boolean);
  // An account without regions sees all figures, also unpublished ones. So nobody gets one just by belonging to the agency.
  const defaultRole = value('OIDC_DEFAULT_ROLE') ?? 'none';
  if (defaultRole !== 'viewer' && defaultRole !== 'none') throw new Error('OIDC_DEFAULT_ROLE must be "viewer" or "none"');
  const roleClaim = value('OIDC_ROLE_CLAIM') ?? null;
  const roleMap = parseRoleMap(value('OIDC_ROLE_MAP'));
  if ((roleClaim === null) !== (roleMap.size === 0)) throw new Error('OIDC_ROLE_CLAIM and OIDC_ROLE_MAP belong together');
  const sessionHours = Number(value('OIDC_SESSION_HOURS') ?? 12);
  if (!(sessionHours > 0 && sessionHours <= 720)) throw new Error('OIDC_SESSION_HOURS must be between 1 and 720');

  return {
    issuer,
    clientId: required('OIDC_CLIENT_ID'),
    clientSecret: required('OIDC_CLIENT_SECRET'),
    label: value('OIDC_LABEL') ?? 'akun instansi',
    scopes: value('OIDC_SCOPES') ?? 'openid email profile',
    allowedDomains: domains.includes('*') ? null : domains,
    trustEmail: envFlag('OIDC_TRUST_EMAIL', env),
    trustSecondFactor: envFlag('OIDC_TRUST_SECOND_FACTOR', env),
    defaultRole: defaultRole === 'none' ? null : defaultRole,
    roleClaim,
    roleMap,
    regionClaim: value('OIDC_REGION_CLAIM') ?? null,
    allowPasswords: envFlag('OIDC_ALLOW_PASSWORDS', env),
    sessionHours,
  };
}
