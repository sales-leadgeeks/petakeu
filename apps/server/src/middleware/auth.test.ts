import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authenticateAccessToken } from '../services/session-service';

import { allowVisitors, hasMinimumRole, isPublicRole, isRole, requireAnyRole, requireAuth, requireRole } from './auth';

import type { Request, Response } from 'express';

vi.mock('../services/session-service', () => ({ authenticateAccessToken: vi.fn() }));

describe('role hierarchy', () => {
  it('recognizes the four supported roles and rejects unknown claims', () => {
    expect(isRole('public')).toBe(true);
    expect(isRole('admin')).toBe(true);
    expect(isRole('owner')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it('allows higher roles to satisfy minimum-role checks', () => {
    expect(hasMinimumRole('admin', 'viewer')).toBe(true);
    expect(hasMinimumRole('operator', 'operator')).toBe(true);
    expect(hasMinimumRole('viewer', 'operator')).toBe(false);
    expect(hasMinimumRole('public', 'viewer')).toBe(false);
  });

  it('supports exact allow lists for non-hierarchical actions', () => {
    const next = (error?: unknown) => error;
    const request = { user: { sub: 'operator-1', role: 'operator' } } as never;

    expect(requireAnyRole('operator', 'admin')(request, {} as never, next)).toBeUndefined();
    expect(requireAnyRole('viewer', 'admin')(request, {} as never, next)).toBeInstanceOf(Error);
    expect(requireRole('viewer')(request, {} as never, next)).toBeUndefined();
  });
});

describe('isPublicRole', () => {
  const req = (user?: { sub: string; role?: string }) => ({ user }) as never;

  it('treats the public role as public', () => {
    expect(isPublicRole(req({ sub: 'p', role: 'public' }))).toBe(true);
  });

  it('fails closed for a missing user, missing role or unknown role', () => {
    expect(isPublicRole(req())).toBe(true);
    expect(isPublicRole(req({ sub: 'x' }))).toBe(true);
    expect(isPublicRole(req({ sub: 'x', role: 'owner' }))).toBe(true);
  });

  it('treats viewer and above as non-public', () => {
    expect(isPublicRole(req({ sub: 'v', role: 'viewer' }))).toBe(false);
    expect(isPublicRole(req({ sub: 'o', role: 'operator' }))).toBe(false);
    expect(isPublicRole(req({ sub: 'a', role: 'admin' }))).toBe(false);
  });

  it("rejects a public request with requireRole('viewer')", () => {
    const next = (error?: unknown) => error;
    const request = { user: { sub: 'p', role: 'public' } } as never;
    expect(requireRole('viewer')(request, {} as never, next)).toBeInstanceOf(Error);
  });
});

describe('identifying the caller', () => {
  const account = { id: 'u-1', email: 'op@contoh.go.id', name: 'Operator', role: 'operator' as const };

  beforeEach(() => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.mocked(authenticateAccessToken).mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  async function run(middleware: typeof requireAuth, authorization?: string) {
    const req = { headers: { authorization } } as unknown as Request;
    const error = await new Promise<unknown>((resolve) => middleware(req, {} as Response, resolve));
    return { error, user: req.user };
  }

  it('takes the account from the session, never from the token itself', async () => {
    vi.mocked(authenticateAccessToken).mockResolvedValue({ user: account, sessionId: 's-1' });
    const { error, user } = await run(requireAuth, 'Bearer abc');
    expect(error).toBeUndefined();
    expect(authenticateAccessToken).toHaveBeenCalledWith('abc');
    expect(user).toEqual({ sub: 'u-1', email: 'op@contoh.go.id', name: 'Operator', role: 'operator', sessionId: 's-1' });
  });

  it('lets visitors in only where allowed', async () => {
    expect((await run(allowVisitors)).user).toEqual({ sub: 'anonymous', role: 'public' });
    const { error, user } = await run(requireAuth);
    expect(error).toMatchObject({ statusCode: 401, details: { code: 'NOT_SIGNED_IN' } });
    expect(user).toBeUndefined();
  });

  it('answers 401 to a bad token even on public pages, so that the app renews it', async () => {
    vi.mocked(authenticateAccessToken).mockResolvedValue(null);
    expect((await run(allowVisitors, 'Bearer expired')).error).toMatchObject({ statusCode: 401 });
    expect((await run(allowVisitors, 'Basic abc')).error).toMatchObject({ statusCode: 401 });
    expect(authenticateAccessToken).toHaveBeenCalledTimes(1);
  });

  it('passes on a database failure instead of treating the caller as a visitor', async () => {
    vi.mocked(authenticateAccessToken).mockRejectedValue(new Error('database away'));
    const { error, user } = await run(allowVisitors, 'Bearer abc');
    expect(error).toMatchObject({ message: 'database away' });
    expect(user).toBeUndefined();
  });

  it('has no fallback identity when AUTH_SECRET is missing', async () => {
    vi.stubEnv('AUTH_SECRET', '');
    expect((await run(requireAuth)).error).toMatchObject({ statusCode: 401 });
  });

  it('makes everyone the developer account when sign-in is switched off', async () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    expect((await run(requireAuth)).user).toMatchObject({ sub: 'dev-user', role: 'admin' });
  });
});
