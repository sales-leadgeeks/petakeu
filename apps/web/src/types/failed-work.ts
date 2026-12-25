export type FailedWorkKind = "upload" | "report" | "mail" | "webhook";

/** Work that failed because of the system, waiting for an administrator (`GET /failed-work`). */
export interface FailedWork {
  kind: FailedWorkKind;
  id: string;
  title: string;
  person: string | null;
  /** Technical cause. */
  detail: string;
  failedAt: string;
  /** A mail that may have arrived after all. */
  mayHaveArrived: boolean;
}

export interface FailedWorkList {
  data: FailedWork[];
  meta: { waiting: Record<FailedWorkKind, number> };
}
