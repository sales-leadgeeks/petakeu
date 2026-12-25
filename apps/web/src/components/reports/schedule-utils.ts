import type { ReportSchedule, ScheduleTimezone } from "../../types/report-schedule";

export const WEEKDAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;
export const TIMEZONE_LABELS: Record<ScheduleTimezone, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

/** "Setiap Senin pukul 07.30 WIB" */
export function describeTime({ cadence, day, time, timezone }: Pick<ReportSchedule, "cadence" | "day" | "time" | "timezone">): string {
  const when = cadence === "weekly" ? `Setiap ${WEEKDAYS[day - 1]}` : day > 28 ? `Setiap bulan tanggal ${day}, atau hari terakhir bila lebih pendek,` : `Setiap bulan tanggal ${day}`;
  return `${when} pukul ${time.replace(":", ".")} ${TIMEZONE_LABELS[timezone]}`;
}

/** Addresses as people type or paste them: separated by commas, semicolons, spaces or lines. */
export function parseRecipients(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((address) => address.trim().toLowerCase()).filter(Boolean))];
}

const ADDRESS = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>().]+$/;

/** What is wrong with the list, or null. The server judges the domains as well. */
export function recipientProblem(recipients: readonly string[]): string | null {
  if (recipients.length === 0) return "Isi paling sedikit satu penerima.";
  if (recipients.length > 20) return "Paling banyak 20 penerima.";
  const wrong = recipients.find((address) => !ADDRESS.test(address));
  return wrong ? `"${wrong}" bukan alamat surel.` : null;
}
