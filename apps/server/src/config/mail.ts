/** `SMTP_*` and `EMAIL_FROM`: one mail server and one sender for everything Petakeu sends. */
export interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

const value = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() || undefined;

/** Null while no mail server is set up. */
export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig | null {
  const [host, from] = [value(env, 'SMTP_HOST'), value(env, 'EMAIL_FROM')];
  if (!host || !from) return null;
  const port = Number(value(env, 'SMTP_PORT') ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('SMTP_PORT must be a number between 1 and 65535');
  const secure = value(env, 'SMTP_SECURE')?.toLowerCase();
  return { host, port, secure: secure ? secure === 'true' : port === 465, user: value(env, 'SMTP_USER'), pass: value(env, 'SMTP_PASS'), from };
}
