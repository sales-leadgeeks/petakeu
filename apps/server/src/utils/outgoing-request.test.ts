import { createServer } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { signWebhook, webhookUrl } from '../services/webhook-service';

import { PrivateAddressError, isPublicAddress, postJson } from './outgoing-request';

import type { AddressInfo } from 'node:net';

describe('calls to addresses that people enter', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('tell public addresses from internal ones, however they are written', () => {
    for (const address of ['8.8.8.8', '103.1.2.3', '172.32.0.1', '2606:4700::1111', '2404:6800:4003::200e']) expect(isPublicAddress(address), address).toBe(true);
    for (const address of [
      '127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:a00:1::1', '2001::1', 'db', '',
    ]) expect(isPublicAddress(address), address).toBe(false);
  });

  it('are refused when they are entered: no HTTPS, a password in it, or an internal address', () => {
    expect(webhookUrl('https://Contoh.go.id/petakeu')).toBe('https://contoh.go.id/petakeu');
    for (const [url, reason] of [
      ['contoh.go.id', /tidak valid/], ['http://contoh.go.id', /https/], ['ftp://contoh.go.id', /https/], ['https://a:b@contoh.go.id', /kata sandi/],
      ['https://localhost/x', /internal/], ['https://127.0.0.1', /internal/], ['https://0x7f.1/', /internal/], ['https://2130706433/', /internal/], ['https://[::1]/', /internal/], ['https://169.254.169.254/latest', /internal/],
    ] as const) expect(() => webhookUrl(url), url).toThrow(reason);
    vi.stubEnv('WEBHOOK_PRIVATE_HOSTS', 'sipd.internal, 10.1.2.3');
    expect(webhookUrl('http://sipd.internal:8080/x')).toBe('http://sipd.internal:8080/x');
    expect(webhookUrl('http://10.1.2.3/x')).toBe('http://10.1.2.3/x');
    expect(() => webhookUrl('http://10.1.2.4/x')).toThrow(/https/);
    expect(() => webhookUrl('ftp://10.1.2.3/x')).toThrow(/https/);
  });

  it('are checked again when connecting, and redirects are not followed', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url!);
      if (req.url === '/slow') return;
      res.writeHead(req.url === '/redirect' ? 302 : 204, { Location: '/elsewhere' }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const post = (url: string, allowPrivate: boolean, timeoutMs = 2_000) => postJson(new URL(url), {}, '{}', { allowPrivate, timeoutMs });
    try {
      // The name is an innocent one; what it points to is not.
      await expect(post(`http://localhost:${port}/`, false)).rejects.toThrow(PrivateAddressError);
      await expect(post(`http://127.0.0.1:${port}/`, false)).rejects.toThrow(PrivateAddressError);
      expect(seen).toEqual([]);
      await expect(post(`http://localhost:${port}/ok`, true)).resolves.toBe(204);
      await expect(post(`http://127.0.0.1:${port}/redirect`, true)).resolves.toBe(302);
      expect(seen).toEqual(['/ok', '/redirect']);
      await expect(post(`http://127.0.0.1:${port}/slow`, true, 50)).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('are signed as the Standard Webhooks specification says', () => {
    // The example of the specification.
    expect(signWebhook('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}')).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });
});
