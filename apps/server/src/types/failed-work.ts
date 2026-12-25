export const FAILED_WORK_KINDS = ['upload', 'report', 'mail'] as const;
export type FailedWorkKind = (typeof FAILED_WORK_KINDS)[number];

export interface FailedWork {
  kind: FailedWorkKind;
  id: string;
  /** File name, months of the report, or subject of the mail. */
  title: string;
  /** Who uploaded or asked for it, or who should have received the mail. */
  person: string | null;
  /** Technical, for the administrator. */
  detail: string;
  failedAt: string;
  /** A mail that may have arrived after all; sending it again might send it twice. */
  mayHaveArrived: boolean;
}

export interface FailedWorkList {
  items: FailedWork[];
  /** Work that is still on its way, by kind. */
  waiting: Record<FailedWorkKind, number>;
}
