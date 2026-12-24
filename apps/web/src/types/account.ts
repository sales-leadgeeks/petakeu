import type { SignedInUser } from "../lib/auth";

/** What this installation offers on its sign-in pages. */
export interface AuthOptions {
  /** False without a mail server: only an admin can reset a password. */
  passwordResetByEmail: boolean;
}

export interface InvitePreview {
  email: string;
  name: string;
  role: SignedInUser["role"];
  expiresAt: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  /** False for accounts that sign in through an identity provider. */
  available: boolean;
  required: boolean;
  recoveryCodesLeft: number;
}

export interface TwoFactorSetup {
  secret: string;
  uri: string;
  /** Goes back with the first code. */
  token: string;
}

export interface UserSession {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}
