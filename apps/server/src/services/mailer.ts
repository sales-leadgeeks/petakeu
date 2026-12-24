import { parsePort, readTrimmed } from '../types/scheduled-report';
import { logger } from '../utils/logger';

import { createSmtpTransport, escapeHtml } from './report-email-service';

import type { ReportEmailTransport, SmtpConnectionConfig } from './report-email-service';

/** One plain message to one person, for accounts. Recipients and contents are never logged. */
export interface PlainMessage {
  to: string;
  subject: string;
  paragraphs: string[];
  link?: { label: string; url: string };
}

type MailConfig = SmtpConnectionConfig & { from: string };

export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig | null {
  const host = readTrimmed(env, 'SMTP_HOST');
  const from = readTrimmed(env, 'EMAIL_FROM', 'REPORT_EMAIL_FROM', 'APPROVAL_EMAIL_FROM');
  const errors: string[] = [];
  const port = parsePort(readTrimmed(env, 'SMTP_PORT'), errors);
  if (!host || !from || errors.length > 0) return null;
  const secure = readTrimmed(env, 'SMTP_SECURE')?.toLowerCase();
  return {
    host,
    port,
    secure: secure ? secure === 'true' : port === 465,
    user: readTrimmed(env, 'SMTP_USER'),
    pass: readTrimmed(env, 'SMTP_PASS'),
    from,
  };
}

let transportForTests: ReportEmailTransport | undefined;

/** Replaces the mail server with a recorder; `undefined` restores it. */
export function setMailTransportForTests(transport: ReportEmailTransport | undefined): void {
  transportForTests = transport;
}

export function isMailConfigured(): boolean {
  return transportForTests !== undefined || mailConfig() !== null;
}

/** Sends the message. Resolves to false when it could not be sent; never throws. */
export async function sendMail(message: PlainMessage): Promise<boolean> {
  const config = mailConfig();
  const transport = transportForTests ?? (config ? createSmtpTransport(config) : undefined);
  if (!transport) return false;

  const text = [...message.paragraphs, ...(message.link ? [`${message.link.label}: ${message.link.url}`] : [])].join('\n\n');
  const html = [
    ...message.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`),
    ...(message.link ? [`<p><a href="${escapeHtml(message.link.url)}">${escapeHtml(message.link.label)}</a></p>`] : []),
  ].join('');
  try {
    await transport.sendMail({
      from: config?.from,
      to: message.to,
      subject: `[Petakeu] ${message.subject}`,
      text,
      html,
    });
    return true;
  } catch (error) {
    const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
    logger.error({ code, responseCode, subject: message.subject }, '[mail] Message not sent');
    return false;
  }
}
