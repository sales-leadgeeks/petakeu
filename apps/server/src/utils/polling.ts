import { logger } from './logger';

/** Looks for work every few seconds, one turn at a time. `close` waits for the turn that is running. */
export function startPolling(name: string, everyMs: number, work: (stopped: () => boolean) => Promise<unknown>): { close(): Promise<void> } {
  let current: Promise<unknown> | null = null;
  let closing = false;
  const timer = setInterval(() => {
    current ??= work(() => closing)
      .catch((err: unknown) => logger.error({ err, work: name }, '[polling] Turn failed'))
      .finally(() => { current = null; });
  }, everyMs);
  return {
    close: async () => {
      closing = true;
      clearInterval(timer);
      await current;
    },
  };
}
