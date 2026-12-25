import { setTimeout as sleep } from 'node:timers/promises';

import { chromium } from 'playwright-core';

const CHECK_EVERY_MS = 30_000;
const ANSWER_WITHIN_MS = 20_000;

/**
 * The browser that draws PDF reports, as a process of its own (`browser` in
 * docker-compose.prod.yml). It holds no secret and reaches nothing but the web
 * app; the server connects to it at `PDF_BROWSER_URL`.
 */
/** Opens and closes a page, like a report would. */
async function answers(endpoint: string): Promise<boolean> {
  const open = async () => {
    const browser = await chromium.connect(endpoint, { timeout: ANSWER_WITHIN_MS });
    await (await browser.newPage()).close();
    await browser.close();
    return true;
  };
  return Promise.race([open().catch(() => false), sleep(ANSWER_WITHIN_MS, false, { ref: false })]);
}

async function main(): Promise<void> {
  const server = await chromium.launchServer({
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3000),
    // On a private network, so a fixed path will do.
    wsPath: '/',
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  });
  console.log(`[pdf-browser] Listening at ${server.wsEndpoint()}`);
  let stopping = false;
  // A browser that ends by itself cannot be used again; whoever runs this starts a new one.
  server.on('close', () => process.exit(stopping ? 0 : 1));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      stopping = true;
      void server.close();
    });
  }
  // A browser that hangs does not end by itself, and every report would wait for it. Twice, because a large report can keep it busy.
  for (let silent = 0; !stopping; ) {
    await sleep(CHECK_EVERY_MS, undefined, { ref: false });
    silent = (await answers(server.wsEndpoint())) ? 0 : silent + 1;
    if (silent < 2 || stopping) continue;
    console.error('[pdf-browser] The browser does not answer; ending it');
    await server.kill();
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error('[pdf-browser]', error);
  process.exit(1);
});
