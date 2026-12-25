import type { ScopeRegion } from "./scope";

export type ApiPermission = "revenue:read" | "targets:read";

/** A key with which another system reads published figures (`GET /api-keys`). */
export interface ApiKey {
  id: string;
  name: string;
  /** Last characters of the key. */
  hint: string;
  permissions: ApiPermission[];
  /** Empty: all regions. */
  regions: ScopeRegion[];
  requestsPerMinute: number;
  createdBy: string | null;
  /** Whoever made it knows the key, and can no longer sign in. */
  creatorDisabled: boolean;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  status: "active" | "expired" | "revoked";
}

export interface ApiKeyInput {
  name: string;
  permissions: ApiPermission[];
  regionIds: string[];
  expiresInDays: number;
  requestsPerMinute: number;
}

export interface WebhookDelivery {
  id: string;
  type: "period.published" | "ping";
  status: "waiting" | "sending" | "delivered" | "failed" | "dismissed";
  attempts: number;
  result: string | null;
  createdAt: string;
}

/** An address that is called when new figures are published (`GET /webhooks`). */
export interface Webhook {
  id: string;
  name: string;
  url: string;
  createdBy: string | null;
  createdAt: string;
  deliveries: WebhookDelivery[];
}
