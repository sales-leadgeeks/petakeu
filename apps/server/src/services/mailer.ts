import * as nodemailer from 'nodemailer';

import { mailConfig } from '../config/mail';
import { logger } from '../utils/logger';

import type { SendMailOptions } from 'nodemailer';

/** One plain message to one person. Recipients and contents are never logged. */
export interface PlainMessage {
  to: string;
  subject: string;
  paragraphs: readonly string[];
  link?: { label: string; url: string };
  attachments?: SendMailOptions['attachments'];
}

export interface MailTransport {
  sendMail(options: SendMailOptions): Promise<unknown>;
}

let transportForTests: MailTransport | undefined;
let transport: { key: string; mailer: MailTransport } | undefined;
/** Set by the transport below, for each message by its options. */
const handedOver = new WeakSet<object>();

/** Errors after this moment leave open whether the server took the message. */
export class HandedOverError extends Error {
  constructor(readonly reason: unknown) {
    super('The connection broke while the message was being handed over');
  }
}

/** Replaces the mail server with a recorder; `undefined` restores it. */
export function setMailTransportForTests(replacement: MailTransport | undefined): void {
  transportForTests = replacement;
}

export function isMailConfigured(): boolean {
  return transportForTests !== undefined || mailConfig() !== null;
}

function getTransport(): { mailer: MailTransport; from: string } | null {
  const config = mailConfig();
  if (transportForTests) return { mailer: transportForTests, from: config?.from ?? 'petakeu@contoh.go.id' };
  if (!config) return null;
  const key = JSON.stringify(config);
  if (transport?.key !== key) {
    // With an account the connection must be encrypted, or anyone on the way could read the password.
    // Bounded, so that a mail server that hangs cannot hold up the sender.
    const mailer = nodemailer.createTransport({
      host: config.host, port: config.port, secure: config.secure, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 60_000,
      ...(config.user && config.pass ? { auth: { user: config.user, pass: config.pass }, requireTLS: true } : {}),
    });
    // Nodemailer reports a lost connection the same way before and during the message. It connects
    // the message to the server only once the server is ready for it, so that is the moment to remember.
    mailer.use('stream', (mail, done) => {
      const { message } = mail;
      const open = message.createReadStream.bind(message);
      message.createReadStream = (...options) => {
        const { marker } = mail.data as { marker?: object };
        const stream = open(...options);
        const pipe = stream.pipe.bind(stream);
        stream.pipe = (...target) => {
          if (marker) handedOver.add(marker);
          return pipe(...target);
        };
        return stream;
      };
      done();
    });
    transport = { key, mailer };
  }
  return { mailer: transport.mailer, from: config.from };
}

export function escapeHtml(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' };
  return value.replace(/[&<>'"]/g, (character) => entities[character]);
}

/** Hands the message to the mail server; throws what the server or the connection answers. */
export async function deliverMail({ to, subject, paragraphs, link, attachments }: PlainMessage): Promise<void> {
  const target = getTransport();
  if (!target) throw new Error('No mail server is set up');
  const lines = (paragraph: string) => escapeHtml(paragraph).replace(/\n/g, '<br>');
  const marker = {};
  const options: SendMailOptions & { marker: object } = {
    marker,
    from: target.from,
    to,
    subject: `[Petakeu] ${subject.replace(/[\r\n]+/g, ' ')}`,
    text: [...paragraphs, ...(link ? [`${link.label}: ${link.url}`] : [])].join('\n\n'),
    html: [...paragraphs.map((paragraph) => `<p>${lines(paragraph)}</p>`), ...(link ? [`<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`] : [])].join(''),
    ...(attachments ? { attachments } : {}),
  };
  try {
    await target.mailer.sendMail(options);
  } catch (error) {
    // An answer from the server says clearly that it did not take the message.
    if (handedOver.has(marker) && (error as { responseCode?: unknown }).responseCode === undefined) throw new HandedOverError(error);
    throw error;
  }
}

/** For messages that someone waits for, such as invitations. Resolves to false when it could not be sent; never throws. */
export async function sendMail(message: PlainMessage): Promise<boolean> {
  if (!isMailConfigured()) return false;
  try {
    await deliverMail(message);
    return true;
  } catch (error) {
    const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
    logger.error({ code, responseCode, subject: message.subject }, '[mail] Message not sent');
    return false;
  }
}
