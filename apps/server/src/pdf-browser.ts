import { chromium } from 'playwright-core';

/**
 * The browser that draws PDF reports, as a process of its own (`browser` in
 * docker-compose.prod.yml). It holds no secret and reaches nothing but the web
 * app; the server connects to it at `PDF_BROWSER_URL`.
 */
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
}

main().catch((error: unknown) => {
  console.error('[pdf-browser]', error);
  process.exit(1);
});
