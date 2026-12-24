import type { Role } from '../middleware/auth';

/** Roles an account can have. `public` is for visitors without one. */
export type AccountRole = Exclude<Role, 'public'>;

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
}

/** Where a session or a request comes from, as shown to its owner. */
export interface ClientInfo {
  ipAddress?: string;
  userAgent?: string;
}

/** What the web app needs to act as the signed-in user. */
export interface SignedInSession {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  user: AccountUser;
}

/** `refreshToken` travels only in an HttpOnly cookie, never in a body. */
export interface IssuedSession extends SignedInSession {
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface SessionListItem {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface InvitePreview {
  email: string;
  name: string;
  role: AccountRole;
  expiresAt: string;
}

/** Tells the sign-in pages what this installation offers. */
export interface AuthOptions {
  /** False when no mail server is configured: only an admin can reset a password. */
  passwordResetByEmail: boolean;
}
