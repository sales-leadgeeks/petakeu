import type { ReportAmountBasis, ReportType } from "./report";

export type ScheduleCadence = "weekly" | "monthly";
export type ScheduleTimezone = "Asia/Jakarta" | "Asia/Makassar" | "Asia/Jayapura";

export interface ReportScheduleInput {
  name: string;
  cadence: ScheduleCadence;
  /** Weekly: 1 is Monday. Monthly: day of the month; the last day in shorter months. */
  day: number;
  /** HH:MM */
  time: string;
  timezone: ScheduleTimezone;
  recipients: string[];
  format: "pdf" | "excel";
  /** Both empty: every region the owner may see. */
  regionIds: string[];
  provinceIds: string[];
  revenueTypes: string[];
  rankingCriterion: string;
  amountBasis: ReportAmountBasis;
  reportType: ReportType;
  templateId: string | null;
  enabled: boolean;
}

export interface ReportSchedule extends ReportScheduleInput {
  templateName: string | null;
  id: string;
  owner: { id: string; name: string };
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: "running" | "sent" | "failed" | null;
  lastError: string | null;
}

export interface ReportScheduleList {
  data: ReportSchedule[];
  meta: {
    mailConfigured: boolean;
    /** Empty: only the own address. */
    recipientDomains: string[];
  };
}
