/**
 * For work that takes in everything there is when it starts: whoever asks while
 * it runs needs another run, and one is enough for all of them. So there is never
 * more than one running and one waiting, however many ask.
 */
export function oneByOne<T>(work: () => Promise<T>): () => Promise<T> {
  let running: Promise<unknown> = Promise.resolve();
  let next: Promise<T> | null = null;
  return () =>
    (next ??= running
      .catch(() => undefined)
      .then(() => {
        next = null;
        const run = work();
        running = run;
        return run;
      }));
}
