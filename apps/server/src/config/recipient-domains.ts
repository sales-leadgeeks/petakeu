/**
 * `REPORT_SCHEDULE_RECIPIENT_DOMAINS`: where scheduled reports may be sent, for
 * example `jatengprov.go.id, *.go.id`. Unset: only to the owner of the schedule.
 */
export function recipientDomains(env: NodeJS.ProcessEnv = process.env): string[] {
  const domains = (env.REPORT_SCHEDULE_RECIPIENT_DOMAINS ?? '').split(/[\s,;]+/).map((domain) => domain.trim().toLowerCase()).filter(Boolean);
  const wrong = domains.find((domain) => !/^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain));
  if (wrong) throw new Error(`REPORT_SCHEDULE_RECIPIENT_DOMAINS: "${wrong}" is not a domain such as jatengprov.go.id or *.go.id`);
  return domains;
}
