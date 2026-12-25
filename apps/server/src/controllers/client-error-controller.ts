import { z } from 'zod';

import { asyncHandler } from '../utils/async-handler';
import { logger } from '../utils/logger';
import { clientErrorsTotal } from '../utils/metrics';
import { parseBody } from '../utils/parse-body';
import { scrub } from '../utils/scrub';

const clientErrorSchema = z.object({
  message: z.string().max(5_000),
  stack: z.string().max(20_000).optional(),
  /** Without query: filters and links can name people. */
  path: z.string().max(2_000).regex(/^\/[^?#]*$/),
  release: z.string().max(100).regex(/^[\w.-]*$/),
});

/** Goes to the log, without who it was. */
export const reportClientError = asyncHandler(async (req, res) => {
  const { message, stack, path, release } = parseBody(clientErrorSchema, req.body);
  clientErrorsTotal.inc();
  logger.warn(
    { client_error: { message: scrub(message, 500), stack: stack && scrub(stack, 4_000), path: scrub(path, 200), release, browser: scrub(req.headers['user-agent'] ?? '', 200) } },
    '[client] Error in the web app',
  );
  res.status(204).end();
});
