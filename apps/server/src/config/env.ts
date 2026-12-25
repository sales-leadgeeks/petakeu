import { parse as parseConnectionString } from 'pg-connection-string';

import { envFlag } from './env-flag';
import { mailConfig } from './mail';
import { loadOidcConfig } from './oidc';
import { anomalyConfig } from './anomaly';
import { auditRetentionDays } from './audit-retention';
import { pdfBrowser } from './pdf-browser';
import { rateLimitFactor } from './rate-limit-factor';
import { allowedOrigins } from './origins';
import { recipientDomains } from './recipient-domains';
import { trustedProxies } from './trust-proxy';
import { webhookPrivateHosts } from './webhooks';

export interface EnvConfig {
  port: number;
  nodeEnv: string;
  databaseUrl?: string;
  redisUrl?: string;
  authSecret?: string;
  /** The secret before the last rotation: still accepted, never used for anything new. */
  authSecretPrevious?: string;
  authDisabled: boolean;
  /** Administrators cannot do anything before they have set up a second factor. */
  requireAdminTwoFactor: boolean;
  authIssuer: string;
  authAudience: string;
  /** Address of the web app, for links in e-mails. No trailing slash. */
  appPublicUrl: string;
  storageEndpoint: string;
  storageAccessKey: string;
  storageSecretKey: string;
  storageRegion: string;
  storageBucket: string;
  storageReportsBucket: string;
  choroplethCacheTtl: number;
  regionSummaryCacheTtl: number;
}

/** Development falls back to what docker-compose.dev.yml uses; production must say it. */
function storageCredentials(env: NodeJS.ProcessEnv = process.env): Pick<EnvConfig, 'storageAccessKey' | 'storageSecretKey'> {
  const production = env.NODE_ENV === 'production';
  return {
    storageAccessKey: env.STORAGE_ACCESS_KEY || (production ? '' : 'admin'),
    storageSecretKey: env.STORAGE_SECRET_KEY || (production ? '' : 'password123'),
  };
}

export function loadEnv(): EnvConfig {
  return {
    port: Number(process.env.PORT ?? 4000),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    authSecret: process.env.AUTH_SECRET,
    authSecretPrevious: process.env.AUTH_SECRET_PREVIOUS || undefined,
    authDisabled: envFlag('AUTH_DISABLED'),
    requireAdminTwoFactor: envFlag('REQUIRE_ADMIN_TWO_FACTOR'),
    authIssuer: process.env.AUTH_ISSUER || 'petakeu',
    authAudience: process.env.AUTH_AUDIENCE || 'petakeu-api',
    appPublicUrl: (process.env.APP_PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, ''),
    storageEndpoint: process.env.STORAGE_ENDPOINT ?? 'http://localhost:9000',
    ...storageCredentials(),
    storageRegion: process.env.STORAGE_REGION ?? 'us-east-1',
    storageBucket: process.env.STORAGE_BUCKET ?? 'uploads',
    storageReportsBucket: process.env.STORAGE_REPORTS_BUCKET ?? 'reports',
    choroplethCacheTtl: Number(process.env.CHOROPLETH_CACHE_TTL ?? 300),
    regionSummaryCacheTtl: Number(process.env.REGION_SUMMARY_CACHE_TTL ?? 180),
  };
}

/** The identity everyone has while AUTH_DISABLED=true. */
export const DEV_USER_ID = 'dev-user';

/** Passwords that are in every tutorial, this repository's development setup included. */
const KNOWN_PASSWORDS = new Set(['password123', 'minioadmin', 'password', 'petakeu', 'admin', 'postgres', 'changeme']);

/** Refuses to start in production with missing or well-known credentials, or with settings that cannot work. */
export function assertProductionConfig(env: EnvConfig): void {
  trustedProxies();
  rateLimitFactor();
  auditRetentionDays();
  mailConfig();
  recipientDomains();
  pdfBrowser();
  anomalyConfig();
  webhookPrivateHosts();
  if (env.nodeEnv !== 'production') return;
  if (!env.storageAccessKey || !env.storageSecretKey) throw new Error('STORAGE_ACCESS_KEY and STORAGE_SECRET_KEY must be set in production');
  if (KNOWN_PASSWORDS.has(env.storageSecretKey)) throw new Error('STORAGE_SECRET_KEY is a well-known password. Choose another one');
  if (!env.databaseUrl) throw new Error('DATABASE_URL must be set in production');
  if (KNOWN_PASSWORDS.has(parseConnectionString(env.databaseUrl).password ?? '')) throw new Error('DATABASE_URL uses a well-known password. Choose another one');
  if (rateLimitFactor() === 0) throw new Error('RATE_LIMIT_FACTOR=0 is not allowed in production');
}

const MIN_SECRET_LENGTH = 32;

/**
 * Refuses to start with an unusable identity setup. Without this check a missing
 * variable would silently give every visitor an administrator's rights.
 */
export function assertAuthConfig(env: EnvConfig): void {
  if (env.authDisabled) {
    if (env.nodeEnv === 'production') {
      throw new Error('AUTH_DISABLED=true is not allowed when NODE_ENV=production');
    }
    return;
  }
  if (!env.authSecret || env.authSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `AUTH_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters (make one with "openssl rand -base64 48"). ` +
        'For local development without sign-in, set AUTH_DISABLED=true instead'
    );
  }
  loadOidcConfig();
  allowedOrigins();
  if (env.authSecretPrevious && env.authSecretPrevious.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_SECRET_PREVIOUS must be the former AUTH_SECRET, or be left out`);
  }
  if (env.nodeEnv === 'production' && !process.env.APP_PUBLIC_URL) {
    throw new Error('APP_PUBLIC_URL must be set to the address of the web app: invitations and password resets link to it');
  }
}

export interface AlertConfig {
  /** `ALERTS_ENABLED` (default true): kill switch for IRF alert evaluation. */
  enabled: boolean;
  /** `ALERTS_MIN_COVERAGE` (default 0.8): minimum share of regencies that must have reported. */
  minCoverage: number;
}

/** Read at call time so tests (and a restart-free env change) take effect immediately. */
export function loadAlertConfig(env: NodeJS.ProcessEnv = process.env): AlertConfig {
  const enabledRaw = env.ALERTS_ENABLED?.trim().toLowerCase();
  const enabled = !(enabledRaw === 'false' || enabledRaw === '0' || enabledRaw === 'no' || enabledRaw === 'off');
  const coverageRaw = env.ALERTS_MIN_COVERAGE?.trim();
  const coverage = coverageRaw === undefined || coverageRaw === '' ? Number.NaN : Number(coverageRaw);
  const minCoverage = Number.isFinite(coverage) && coverage >= 0 && coverage <= 1 ? coverage : 0.8;
  return { enabled, minCoverage };
}
