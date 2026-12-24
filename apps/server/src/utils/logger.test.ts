import { Writable } from 'node:stream';

import express from 'express';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { expect, it } from 'vitest';

import { LOG_REDACTION } from './logger';

import type { AddressInfo } from 'node:net';

it('keeps credentials out of the request log', async () => {
  let log = '';
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      log += chunk.toString();
      done();
    },
  });
  const app = express();
  app.use(pinoHttp({ logger: pino({ redact: LOG_REDACTION }, sink) }));
  app.get('/', (_req, res) => {
    res.cookie('petakeu_refresh', 'rahasia-baru').send('ok');
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await fetch(url, { headers: { authorization: 'Bearer rahasia-akses', cookie: 'petakeu_refresh=rahasia-lama' } });
  await new Promise((resolve) => server.close(resolve));
  expect(log).toContain('"url":"/"');
  expect(log).not.toContain('rahasia');
});
