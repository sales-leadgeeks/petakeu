import type { AccountRole } from './auth';
import type { ScopeRegion } from './scope';

/** An account as administrators see it. */
export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  disabled: boolean;
  /** Signs in with an authenticator app as well. */
  twoFactor: boolean;
  /** Has signed in through the agency's identity provider. */
  sso: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  activeSessions: number;
  /** Empty: all regions. Administrators are never limited. */
  regions: ScopeRegion[];
}

/** An invitation nobody has accepted yet. */
export interface OpenInvite {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  regions: ScopeRegion[];
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

/** Result of making a link for someone else. */
export interface LinkDelivery {
  /** True when the link went out by e-mail. */
  sent: boolean;
  /** Only when it did not: for the administrator to hand over. */
  link?: string;
}
