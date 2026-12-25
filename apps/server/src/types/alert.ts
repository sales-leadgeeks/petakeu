export type AlertStatus = 'open' | 'acknowledged' | 'closed';

export interface AlertAssignee {
  id: string;
  name: string;
}

export interface Alert {
  id: string;
  regionId: string;
  regionName: string;
  provinceName: string | null;
  period: string;
  category: 'red' | 'orange';
  irf: number;
  reasons: string[];
  createdAt: string;
  status: AlertStatus;
  statusNote: string | null;
  statusChangedAt: string | null;
  statusChangedBy: string | null;
  assignee: AlertAssignee | null;
  /** By the person who asks. */
  read: boolean;
}

export interface AlertListOptions {
  status?: AlertStatus;
  category?: Alert['category'];
  period?: string;
  assigned?: 'me';
  /** Only what the person who asks has not read. */
  unread?: boolean;
  page: number;
}

export interface AlertPage {
  items: Alert[];
  /** By status, with the other filters applied. */
  counts: Record<AlertStatus, number>;
  total: number;
  page: number;
  pageSize: number;
}
