import { existsSync, readFileSync } from 'node:fs';

/** Settings that can come from a file: `AUTH_SECRET_FILE=/run/secrets/auth_secret` stands for `AUTH_SECRET`. */
export const SECRET_SETTINGS = [
  'AUTH_SECRET', 'AUTH_SECRET_PREVIOUS', 'DATABASE_URL', 'DATABASE_PASSWORD', 'APP_DATABASE_PASSWORD', 'REDIS_URL', 'REDIS_CACHE_URL',
  'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY', 'SMTP_PASS', 'OIDC_CLIENT_SECRET', 'METRICS_TOKEN',
] as const;

/** Files do not show in `docker inspect` or in a crash report, which environment variables do. */
export function readSecretFiles(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of SECRET_SETTINGS) {
    const file = env[`${name}_FILE`]?.trim();
    if (!file) continue;
    if (env[name]) throw new Error(`Set either ${name} or ${name}_FILE, not both`);
    let value: string;
    try {
      value = readFileSync(file, 'utf8').trim();
    } catch (error) {
      throw new Error(`${name}_FILE cannot be read: ${(error as NodeJS.ErrnoException).code ?? String(error)}`, { cause: error });
    }
    // An empty file stands for a setting that is not used.
    if (value) env[name] = value;
  }
  if (env.DATABASE_PASSWORD && env.DATABASE_URL) {
    const url = new URL(env.DATABASE_URL);
    if (url.password) throw new Error('Set the database password either in DATABASE_URL or as DATABASE_PASSWORD, not both');
    url.password = encodeURIComponent(env.DATABASE_PASSWORD);
    env.DATABASE_URL = url.href;
  }
}

/** Imported first by everything that is started from a command line. */
if (existsSync('.env')) process.loadEnvFile();
readSecretFiles();
