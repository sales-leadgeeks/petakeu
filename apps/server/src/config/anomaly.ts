export interface AnomalyConfig {
  /** Flag at this distance or more. */
  threshold: number;
  /** Fewer earlier months than this say nothing. */
  minMonths: number;
}

/** `ANOMALY_THRESHOLD` (3.5) and `ANOMALY_MIN_MONTHS` (6, of the twelve before). */
export function anomalyConfig(env: NodeJS.ProcessEnv = process.env): AnomalyConfig {
  const read = (name: string, standard: number, valid: (value: number) => boolean, rule: string) => {
    const text = env[name]?.trim();
    if (!text) return standard;
    const value = Number(text);
    if (!Number.isFinite(value) || !valid(value)) throw new Error(`${name} must be ${rule}`);
    return value;
  };
  return {
    threshold: read('ANOMALY_THRESHOLD', 3.5, (value) => value >= 1, 'a number of at least 1'),
    minMonths: read('ANOMALY_MIN_MONTHS', 6, (value) => Number.isInteger(value) && value >= 3 && value <= 12, 'a whole number from 3 to 12'),
  };
}
