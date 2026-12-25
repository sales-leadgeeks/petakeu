import { rateLimitFactor } from '../config/rate-limit-factor';
import { connectedRedisClient } from '../db/redis';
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
  limit: number;
  windowSeconds: number;
  /** Who is counted. Null: not counted. */
  keyOf: (req: Request) => string | null;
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
/** Use after `requireAuth`: people behind one office address each get their own count. */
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

async function count(key: string, windowSeconds: number): Promise<{ count: number; secondsLeft: number }> {
  try {
    const client = await connectedRedisClient();
    const [total, , left] = await client.multi().incr(key).expire(key, windowSeconds, 'NX').ttl(key).exec();
    return { count: Number(total), secondsLeft: Math.max(1, Number(left)) };
  } catch (err) {
    logger.debug({ err }, '[rate-limit] Redis unavailable; counting in this process');
    return countLocally(key, windowSeconds);
  }
}

export function rateLimit({ name, limit, windowSeconds, keyOf }: RateLimit) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const factor = rateLimitFactor();
    const who = keyOf(req);
    if (factor === 0 || who === null) return next();
    const allowed = Math.max(1, Math.ceil(limit * factor));
    const { count: total, secondsLeft } = await count(`petakeu:rate:${name}:${who}`, windowSeconds);
    if (total <= allowed) return next();
    rateLimitedTotal.inc({ limit: name });
    res.setHeader('Retry-After', String(secondsLeft));
    const wait = secondsLeft >= 60 ? `${Math.ceil(secondsLeft / 60)} menit` : `${secondsLeft} detik`;
    return next(new AppError(`Terlalu banyak permintaan. Coba lagi dalam ${wait}`, 429, { code: 'RATE_LIMITED', retryAfterSeconds: secondsLeft }));
  };
}

const MINUTE = 60;

/** Everything together, for scripts that hammer the server. An office of a hundred people stays far below it. */
export const apiLimit = rateLimit({ name: 'api', limit: 3000, windowSeconds: 5 * MINUTE, keyOf: byAddress });
/** Guessing passwords, codes and links over many accounts; single accounts have their own lock. */
export const signInLimit = rateLimit({ name: 'sign-in', limit: 100, windowSeconds: 10 * MINUTE, keyOf: byAddress });
/** Each of these may send an e-mail to someone. */
export const mailLimit = rateLimit({ name: 'mail', limit: 20, windowSeconds: 60 * MINUTE, keyOf: byAddress });
export const uploadLimit = rateLimit({ name: 'upload', limit: 30, windowSeconds: 10 * MINUTE, keyOf: byAccount });
export const exportLimit = rateLimit({ name: 'export', limit: 30, windowSeconds: 10 * MINUTE, keyOf: byAccount });
