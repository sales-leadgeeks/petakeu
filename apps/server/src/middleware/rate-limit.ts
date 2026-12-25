import { rateLimitFactor } from '../config/rate-limit-factor';
import { connectedRedisClient } from '../db/redis';
import { accountOfToken } from '../services/session-service';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';
import { rateLimitedTotal } from '../utils/metrics';

import type { NextFunction, Request, Response } from 'express';

/**
 * Counts requests in fixed windows. The count lives in Redis, so it holds for all
 * server processes together; while Redis is away each process counts for itself.
 */
export interface RateLimit {
  /** Part of the counter's name and of the metric. */
  name: string;
  /** From the request when it differs between callers. */
  limit: number | ((req: Request) => number);
  windowSeconds: number;
  /** Who is counted. Null: not counted. */
  keyOf: (req: Request) => string | null;
  /** Requests that succeed do not count. */
  failuresOnly?: boolean;
}

/** One household or office gets a whole IPv6 /64, so single addresses mean nothing there. */
export function clientNetwork(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::/64`;
}

export const byAddress = (req: Request) => clientNetwork(req.ip);
/** Before `requireAuth`: whose token it is, if it is a valid one. People behind one office address each get their own count. */
const byToken = (req: Request) => {
  const account = accountOfToken(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]);
  return account ? `account:${account}` : byAddress(req);
};
/** Another system: counted by its key, not with everyone else behind its address. */
const sendsApiKey = (req: Request) => req.path.startsWith('/integration/') && /^Bearer petakeu_/i.test(req.headers.authorization ?? '');
/** Use after `requireAuth`. */
export const byAccount = (req: Request) => req.user?.sub ?? byAddress(req);

const localCounts = new Map<string, { count: number; endsAt: number }>();

function countLocally(key: string, windowSeconds: number): { count: number; secondsLeft: number } {
  const now = Date.now();
  if (localCounts.size > 10_000) for (const [name, entry] of localCounts) if (entry.endsAt <= now) localCounts.delete(name);
  const known = localCounts.get(key);
  const entry = known && known.endsAt > now ? known : { count: 0, endsAt: now + windowSeconds * 1000 };
  entry.count += 1;
  localCounts.set(key, entry);
  return { count: entry.count, secondsLeft: Math.ceil((entry.endsAt - now) / 1000) };
}

/** A request waits this long for Redis at most; then this process counts alone for a while. */
const REDIS_WAIT_MS = 200;
const REDIS_REST_MS = 5_000;
let restUntil = 0;

/** Null when Redis does not answer in time. */
async function askRedis<T>(ask: (client: Awaited<ReturnType<typeof connectedRedisClient>>) => Promise<T>): Promise<T | null> {
  if (Date.now() < restUntil) return null;
  let timer: NodeJS.Timeout | undefined;
  const answer = connectedRedisClient().then(ask);
  // It may still fail after nobody waits for it any more.
  answer.catch(() => undefined);
  try {
    return await Promise.race([answer, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REDIS_WAIT_MS); })]);
  } catch (err) {
    restUntil = Date.now() + REDIS_REST_MS;
    logger.warn({ err }, '[rate-limit] Redis unavailable; counting in this process');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function count(key: string, windowSeconds: number): Promise<{ count: number; secondsLeft: number }> {
  const reply = await askRedis((client) => client.multi().incr(key).expire(key, windowSeconds, 'NX').ttl(key).exec());
  return reply ? { count: Number(reply[0]), secondsLeft: Math.max(1, Number(reply[2])) } : countLocally(key, windowSeconds);
}

/** Takes one request back out of the count. */
function uncount(key: string): void {
  const local = localCounts.get(key);
  if (local && local.count > 0) local.count -= 1;
  else void askRedis((client) => client.decr(key));
}

export function rateLimit({ name, limit, windowSeconds, keyOf, failuresOnly }: RateLimit) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const factor = rateLimitFactor();
    const who = keyOf(req);
    if (factor === 0 || who === null) return next();
    const allowed = Math.max(1, Math.ceil((typeof limit === 'number' ? limit : limit(req)) * factor));
    const key = `petakeu:rate:${name}:${who}`;
    const { count: total, secondsLeft } = await count(key, windowSeconds);
    if (total <= allowed) {
      // Counted first and taken back later, so that many guesses at the same moment all count.
      if (failuresOnly) res.on('finish', () => { if (res.statusCode < 400) uncount(key); });
      return next();
    }
    rateLimitedTotal.inc({ limit: name });
    res.setHeader('Retry-After', String(secondsLeft));
    const wait = secondsLeft >= 60 ? `${Math.ceil(secondsLeft / 60)} menit` : `${secondsLeft} detik`;
    return next(new AppError(`Terlalu banyak permintaan. Coba lagi dalam ${wait}`, 429, { code: 'RATE_LIMITED', retryAfterSeconds: secondsLeft }));
  };
}

const MINUTE = 60;

/** Everything together, for scripts that hammer the server. Opening a page takes 5 to 15 requests. */
export const apiLimit = rateLimit({ name: 'api', limit: 3000, windowSeconds: 5 * MINUTE, keyOf: (req) => (sendsApiKey(req) ? null : byToken(req)) });
/** Guessing passwords, codes and links over many accounts; single accounts have their own lock. An office may sign in at eight all together. */
export const signInLimit = rateLimit({ name: 'sign-in', limit: 100, windowSeconds: 10 * MINUTE, keyOf: byAddress, failuresOnly: true });
/** Keys have limits of their own; this one is for whoever sends keys that do not exist. Valid keys never meet it. */
export const unknownKeyLimit = rateLimit({ name: 'unknown-api-key', limit: 100, windowSeconds: 10 * MINUTE, keyOf: byAddress });
/** Each of these may send an e-mail to someone. */
export const mailLimit = rateLimit({ name: 'mail', limit: 20, windowSeconds: 60 * MINUTE, keyOf: byAddress });
/** A page that breaks again and again must not fill the log. */
export const clientErrorLimit = rateLimit({ name: 'client-error', limit: 20, windowSeconds: 10 * MINUTE, keyOf: byAddress });
export const uploadLimit = rateLimit({ name: 'upload', limit: 30, windowSeconds: 10 * MINUTE, keyOf: byAccount });
export const exportLimit = rateLimit({ name: 'export', limit: 30, windowSeconds: 10 * MINUTE, keyOf: byAccount });
