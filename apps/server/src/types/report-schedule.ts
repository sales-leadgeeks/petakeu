import type { ScheduleTime } from '../services/report-schedule-time';
import type { ReportScheduleInput } from '../validators/report-schedule';

export interface ReportSchedule extends Omit<ReportScheduleInput, keyof ScheduleTime>, ScheduleTime {
  id: string;
  owner: { id: string; name: string };
  templateName: string | null;
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: 'running' | 'sent' | 'failed' | null;
  lastError: string | null;
}

/** What the form needs to know about the server. */
export interface ReportScheduleOptions {
  mailConfigured: boolean;
  /** Empty: only the own address. */
  recipientDomains: string[];
}
