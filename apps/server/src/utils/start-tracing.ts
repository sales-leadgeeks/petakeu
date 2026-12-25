import type * as Tracing from './tracing';

let stop: (() => Promise<void>) | undefined;

/** Imported right after the settings. Libraries can only be watched when this runs before they are loaded. */
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  // Loaded only when wanted: it takes as long to load as the rest of the server.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  stop = (require('./tracing') as typeof Tracing).startTracing();
}

export async function shutdownTracing(): Promise<void> {
  try {
    await stop?.();
  } catch (error) {
    console.warn('[tracing] The last traces could not be sent', error);
  }
}
