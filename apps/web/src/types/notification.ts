export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** Path within the app. */
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

/** Null where a kind of message has no such channel. */
export interface NotificationPreference {
  kind: string;
  label: string;
  description: string;
  inApp: boolean | null;
  email: boolean | null;
}

export interface UnreadCounts {
  messages: number;
  alerts: number;
}
