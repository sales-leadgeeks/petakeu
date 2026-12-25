export type AlertStatus = "open" | "acknowledged" | "closed";
export type AlertCategory = "red" | "orange";

export interface AlertAssignee {
  id: string;
  name: string;
}

export interface Alert {
  id: string;
  regionId: string;
  regionName: string;
  provinceName: string | null;
  /** YYYY-MM */
  period: string;
  category: AlertCategory;
  irf: number;
  reasons: string[];
  createdAt: string;
  status: AlertStatus;
  statusNote: string | null;
  statusChangedAt: string | null;
  statusChangedBy: string | null;
  assignee: AlertAssignee | null;
  read: boolean;
}

export interface AlertListParams {
  status?: AlertStatus;
  category?: AlertCategory;
  assigned?: "me";
  unread?: boolean;
  page?: number;
}

export interface AlertPage {
  data: Alert[];
  meta: { counts: Record<AlertStatus, number>; total: number; page: number; pageSize: number };
}
