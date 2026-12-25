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

/** For an authenticator app: the QR code's content, and the same secret to type. */
export interface TwoFactorSetup {
  secret: string;
  uri: string;
  /** Goes back with the first code. */
  token: string;
}

/** The first step was right; `challenge` goes back with the code. `setup` when an app must be connected first. */
export interface TwoFactorStep {
  twoFactor: { challenge: string; setup?: Omit<TwoFactorSetup, 'token'> };
}

export type SignInResult = IssuedSession | TwoFactorStep;

export interface TwoFactorStatus {
  enabled: boolean;
  /** Setting it up asks for the password, so not for accounts that only sign in through an identity provider. */
  available: boolean;
  /** This installation demands it from administrators. */
  required: boolean;
  recoveryCodesLeft: number;
  /** False until the owner has said that the codes are written down. */
  recoveryCodesKept: boolean;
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
  /** Sign-in through the agency's identity provider. `decidesAccess`: roles or regions come from there. `passwords`: accounts connected to it may use one here as well. */
  sso: { label: string; decidesAccess: boolean; passwords: boolean } | null;
}
