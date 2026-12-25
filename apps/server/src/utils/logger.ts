import pino from 'pino';

import { loadEnv } from '../config/env';
import { getRequestLogContext } from '../middleware/request-context';

const env = loadEnv();

const isDev = env.nodeEnv !== 'production';

let transportConfig: pino.LoggerOptions['transport'];
if (isDev) {
  try {
    require.resolve('pino-pretty');
    transportConfig = {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname'
      }
    };
  } catch {
    // Fall back to standard JSON logger if pino-pretty cannot be resolved
    transportConfig = undefined;
  }
}

/** Of a request and its answer only what helps to find a mistake. Not the headers: they carry addresses of visitors, and tokens. */
export const REQUEST_LOG = {
  req: ({ id, method, url }: { id?: unknown; method?: string; url?: string }) => ({ id, method, url }),
  res: ({ statusCode }: { statusCode?: number }) => ({ statusCode }),
};

/** Whoever can read the logs must not be able to act as the people in them. */
export const LOG_REDACTION = {
  paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  remove: true
};

/** `LOG_LEVEL`; what nobody knows is not a reason to stop. */
function logLevel(): string {
  const wanted = process.env.LOG_LEVEL?.trim().toLowerCase();
  return wanted && (wanted === 'silent' || wanted in pino.levels.values) ? wanted : isDev ? 'debug' : 'info';
}

export const logger = pino({
  level: logLevel(),
  transport: transportConfig,
  redact: LOG_REDACTION,
  mixin: () => getRequestLogContext(),
  formatters: {
    level: (label) => {
      return { level: label };
    }
  },
  base: {
    service: 'petakeu-api',
    env: env.nodeEnv
  }
});

export const childLogger = (bindings: Record<string, unknown>) => logger.child(bindings);
