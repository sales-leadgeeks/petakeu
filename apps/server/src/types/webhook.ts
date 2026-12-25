export type WebhookEvent =
  | { type: 'period.published'; data: { periods: string[]; regionCodes: string[] } }
  /** Sent on request, to see whether the address answers. */
  | { type: 'ping'; data: Record<string, never> };

export type DeliveryStatus = 'waiting' | 'sending' | 'delivered' | 'failed' | 'dismissed';

export interface WebhookDelivery {
  id: string;
  type: WebhookEvent['type'];
  status: DeliveryStatus;
  attempts: number;
  /** "HTTP 500", or why the address was not reached. */
  result: string | null;
  createdAt: string;
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  createdBy: string | null;
  createdAt: string;
  /** The latest few. */
  deliveries: WebhookDelivery[];
}
