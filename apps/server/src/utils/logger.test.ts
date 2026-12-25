import { Writable } from 'node:stream';

import express from 'express';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { expect, it } from 'vitest';

import { LOG_REDACTION, REQUEST_LOG } from './logger';

import type { AddressInfo } from 'node:net';

it.each([['as the server does', REQUEST_LOG], ['with all headers', undefined]])('keeps credentials out of the request log, %s', async (_how, serializers) => {
  let log = '';
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      log += chunk.toString();
      done();
    },
  });
  const app = express();
  app.use(pinoHttp({ logger: pino({ redact: LOG_REDACTION }, sink), serializers }));
  app.get('/', (_req, res) => {
    res.cookie('petakeu_refresh', 'rahasia-baru').send('ok');
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await fetch(url, { headers: { authorization: 'Bearer rahasia-akses', cookie: 'petakeu_refresh=rahasia-lama', 'x-forwarded-for': '203.0.113.7' } });
  await new Promise((resolve) => server.close(resolve));
  expect(log).toContain('"url":"/"');
  expect(log).not.toContain('rahasia');
  expect(log.includes('203.0.113.7')).toBe(serializers === undefined);
});
