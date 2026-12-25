import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sendWhatsApp, whatsAppNumber } from './whatsapp-adapter';

import type { AddressInfo } from 'node:net';

describe('WhatsApp adapter', () => {
  let server: Server;
  let status = 200;
  let last: { url?: string; authorization?: string; body: unknown };
  const send = () =>
    sendWhatsApp({ phoneNumberId: '123', accessToken: 'rahasia', template: 'kabar', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }, '6281234567890', 'Unggahan\n menunggu', 'https://petakeu.contoh.go.id/alerts');

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => {
        last = { url: request.url, authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) };
        response.writeHead(status).end('{}');
      });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  });
  afterAll(() => { server.close(); });

  it('sends the title and the link in an approved template', async () => {
    expect(await send()).toBe('sent');
    expect(last).toMatchObject({
      url: '/123/messages', authorization: 'Bearer rahasia',
      body: { to: '6281234567890', template: { name: 'kabar', language: { code: 'id' }, components: [{ parameters: [{ text: 'Unggahan menunggu' }, { text: 'https://petakeu.contoh.go.id/alerts' }] }] } },
    });
  });

  it.each([[400, 'refused'], [401, 'later'], [429, 'later'], [503, 'later']])('takes %i as %s', async (code, outcome) => {
    status = code;
    expect(await send()).toBe(outcome);
  });

  it.each([['0812-3456-7890', '6281234567890'], ['+62 812 3456 7890', '6281234567890'], ['6281234567890', '6281234567890'], ['0243551234', null], ['bukan nomor', null]])('reads %s', (input, expected) => {
    expect(whatsAppNumber(input)).toBe(expected);
  });
});
