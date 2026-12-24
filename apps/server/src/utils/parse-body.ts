import { AppError } from './app-error';

import type { z } from 'zod';

/** The validated body, or a 400 whose message is the first problem found. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw new AppError(result.error.issues[0]?.message ?? 'Isian tidak valid', 400, result.error.flatten());
  }
  return result.data;
}
