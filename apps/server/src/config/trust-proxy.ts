import { logger } from '../utils/logger';

import type { NextFunction, Request, Response } from 'express';

/**
 * `TRUST_PROXY`: which proxies may say, with X-Forwarded-For, who the visitor is.
 * A number is the count of proxies in front; otherwise addresses or networks,
 * separated by commas. Unset: nobody, and the address of the connection counts.
 */
export function trustedProxies(env: NodeJS.ProcessEnv = process.env): false | number | string[] {
  const value = env.TRUST_PROXY?.trim() ?? '';
  if (value === '' || /^(?:0|false|no|off)$/i.test(value)) return false;
  if (/^\d+$/.test(value)) return Number(value);
  // Trusting everyone would let each visitor choose the address that is logged and limited.
  if (/^(?:true|yes|on|\*)$/i.test(value)) throw new Error('TRUST_PROXY must be a number of proxies or their addresses, not "true"');
  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
}

let warned = false;

/** Behind a proxy nobody told us about, all visitors share its address, and with it their rate limits. */
export function noticeUnknownProxy(req: Request, _res: Response, next: NextFunction): void {
  if (!warned && req.headers['x-forwarded-for'] !== undefined && trustedProxies() === false) {
    warned = true;
    logger.warn({ proxy: req.socket.remoteAddress }, 'Requests arrive through a proxy, but TRUST_PROXY is not set. All visitors count as one address in rate limits and in the audit trail');
  }
  next();
}
