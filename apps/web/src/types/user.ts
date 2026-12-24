import type { SignedInUser } from "../lib/auth";
import type { ScopeRegion } from "./scope";

export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: SignedInUser["role"];
  disabled: boolean;
  twoFactor: boolean;
  /** Has signed in through the agency's identity provider. */
  sso: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  activeSessions: number;
  /** Empty: all regions. Admins are never limited. */
  regions: ScopeRegion[];
}

export interface OpenInvite {
  id: string;
  email: string;
  name: string;
  role: SignedInUser["role"];
  regions: ScopeRegion[];
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface InviteInput {
  email: string;
  name: string;
  role: SignedInUser["role"];
  /** Empty: all regions. */
  regionIds: string[];
}

/** `link` only when it could not be e-mailed. */
export interface LinkDelivery {
  sent: boolean;
  link?: string;
}
