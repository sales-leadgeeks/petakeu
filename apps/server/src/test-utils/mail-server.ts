import { execFileSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';

import { SMTPServer } from 'smtp-server';
import { vi } from 'vitest';

import type { AddressInfo } from 'node:net';

export interface ReceivedMail {
  to: string;
  subject: string;
  /** The whole message, with quoted-printable parts decoded. */
  raw: string;
}

/** `accept` takes messages; a number refuses the recipient with that code; `hang-up-*` ends the connection at that step. Any password is wrong. */
export type MailServerMood = 'accept' | number | 'hang-up-at-once' | 'hang-up-at-recipient' | 'hang-up-in-message';

export interface TestMailServer {
  received: ReceivedMail[];
  /** Connections, including those that brought nothing. */
  connections: number;
  /** Attempts to sign in, each with a password that came over the line. */
  logins: number;
  mood: MailServerMood;
  close(): Promise<void>;
}

/** A certificate for 127.0.0.1, made for this run, that this process trusts until `distrust`. */
function trustedCertificate(): { key: string; cert: string; distrust: () => void } {
  const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', '-', '-out', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const part = (name: string) => new RegExp(`-----BEGIN ${name}-----[\\s\\S]+?-----END ${name}-----`).exec(pem)![0];
  const cert = part('CERTIFICATE');
  const before = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...before, cert]);
  return { key: part('PRIVATE KEY'), cert, distrust: () => tls.setDefaultCACertificates(before) };
}

/** A mail server on this machine, which the application is told to use. `encrypted` offers STARTTLS. */
export async function startMailServer({ encrypted = false } = {}): Promise<TestMailServer> {
  const identity = encrypted ? trustedCertificate() : null;
  const state: TestMailServer = { received: [], connections: 0, logins: 0, mood: 'accept', close: async () => undefined };
  const smtp = new SMTPServer({
    authOptional: true,
    ...(identity ? { key: identity.key, cert: identity.cert } : { disabledCommands: ['STARTTLS'] }),
    logger: false,
    allowInsecureAuth: true,
    onAuth: (_auth, _session, done) => {
      state.logins += 1;
      done(Object.assign(new Error('no'), { responseCode: 535 }));
    },
    onRcptTo: (_address, _session, done) => {
      if (state.mood === 'hang-up-at-recipient') return sockets.forEach((socket) => socket.destroy());
      return done(typeof state.mood === 'number' ? Object.assign(new Error('no'), { responseCode: state.mood }) : null);
    },
    onData: (stream, session, done) => {
      if (state.mood === 'hang-up-in-message') {
        stream.once('data', () => sockets.forEach((socket) => socket.destroy()));
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        const subject = /^Subject: ((?:.*)(?:\r?\n[ \t].*)*)/m.exec(raw)?.[1] ?? '';
        const [recipient] = session.envelope.rcptTo;
        state.received.push({ to: recipient.address, subject: decodeHeader(subject), raw: decodeBody(raw) });
        done();
      });
    },
  });
  smtp.on('error', () => undefined);
  await new Promise<void>((resolve) => { smtp.listen(0, '127.0.0.1', resolve); });
  const { port } = smtp.server.address() as AddressInfo;

  // In front of it stands a door that can be shut.
  const sockets = new Set<net.Socket>();
  const door = net.createServer((socket) => {
    state.connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket)).on('error', () => undefined);
    if (state.mood === 'hang-up-at-once') return void socket.destroy();
    const inside = net.connect(port, '127.0.0.1');
    inside.on('error', () => socket.destroy()).on('close', () => socket.destroy());
    socket.on('close', () => inside.destroy());
    socket.pipe(inside).pipe(socket);
  });
  await new Promise<void>((resolve) => { door.listen(0, '127.0.0.1', resolve); });

  // The one that was in use before this one, if any.
  const { SMTP_HOST: host = '', SMTP_PORT: formerPort = '' } = process.env;
  vi.stubEnv('SMTP_HOST', '127.0.0.1');
  vi.stubEnv('SMTP_PORT', String((door.address() as AddressInfo).port));
  vi.stubEnv('EMAIL_FROM', 'petakeu@contoh.go.id');
  state.close = async () => {
    identity?.distrust();
    vi.stubEnv('SMTP_HOST', host);
    vi.stubEnv('SMTP_PORT', formerPort);
    sockets.forEach((socket) => socket.destroy());
    await new Promise<void>((resolve) => { door.close(() => resolve()); });
    await new Promise<void>((resolve) => { smtp.close(() => resolve()); });
  };
  return state;
}

function decodeHeader(value: string): string {
  return value.replace(/\r?\n[ \t]/g, '').replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_whole, kind: string, text: string) =>
    kind.toUpperCase() === 'B' ? Buffer.from(text, 'base64').toString() : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/g, (_hex, code: string) => String.fromCharCode(parseInt(code, 16))), 'latin1').toString());
}

function decodeBody(raw: string): string {
  const joined = raw.replace(/=\r?\n/g, '');
  return Buffer.from(joined.replace(/=([0-9A-F]{2})/g, (_hex, code: string) => String.fromCharCode(parseInt(code, 16))), 'latin1').toString();
}
