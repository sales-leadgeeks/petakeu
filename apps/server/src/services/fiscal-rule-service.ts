import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';
import { fromSen, toSen } from '../utils/money';
import { addMonths, currentPeriod } from '../utils/period';

import type { Pool, PoolClient } from 'pg';
import type { FiscalRule, FiscalRuleInput, FiscalRulePreview } from '../types/fiscal-rule';
import type { RevenueType } from '../types/revenue';
import type { UserScope } from '../types/scope';

/** Rates are NUMERIC(6,5), so they are exact as whole hundred-thousandths. */
const RATE_SCALE = 100_000n;
const PREVIEW_MONTHS = 12;
const EXCLUSION_VIOLATION = '23P01';

type Queryable = Pick<Pool | PoolClient, 'query'>;

const RULE_COLUMNS = `
  rule.id::text, rule.revenue_type AS "revenueType", type.name AS "revenueTypeName",
  rule.voided, rule.region_id::text AS "regionId", region.name AS "regionName", region.level AS "regionLevel",
  rule.rate::float8 AS rate, to_char(rule.effective_from, 'YYYY-MM') AS "effectiveFrom",
  to_char(rule.effective_to, 'YYYY-MM') AS "effectiveTo", rule.version, rule.reason,
  user_display_name(rule.created_by) AS "createdBy", rule.created_at AS "createdAt",
  user_display_name(rule.ended_by) AS "endedBy", rule.ended_at AS "endedAt", rule.end_reason AS "endReason"`;
const RULE_FROM = `
  FROM fiscal_rules rule
  LEFT JOIN revenue_types type ON type.code = rule.revenue_type
  LEFT JOIN regions region ON region.id = rule.region_id`;

export interface RuleTarget {
  regionId: string;
  provinceId: string | null;
  revenueType: string;
  period: string;
}

/** `gross × rate`, rounded half up to whole sen. */
export function shareOf(grossSen: bigint, rate: number): bigint {
  const scaled = BigInt(Math.round(rate * Number(RATE_SCALE)));
  return (grossSen * scaled + RATE_SCALE / 2n) / RATE_SCALE;
}

export function ratePercent(rate: number): string {
  return `${Number((rate * 100).toFixed(3)).toLocaleString('id-ID', { maximumFractionDigits: 3 })}%`;
}

/** Every rule in memory, for deciding which one applies to many rows. */
export class FiscalRuleBook {
  constructor(private readonly rules: readonly FiscalRule[]) {}

  static async load(db: Queryable = getPgPool()): Promise<FiscalRuleBook> {
    return new FiscalRuleBook(await fetchRules(db));
  }

  /**
   * The most specific rule in force wins: a kabupaten/kota before its province
   * before the whole country, and within one place a rule for this revenue type
   * before a rule for all types. The database rejects two equally specific
   * rules for the same month.
   */
  resolve(target: RuleTarget): FiscalRule | null {
    const specificity = (rule: FiscalRule) =>
      (rule.regionId === target.regionId ? 4 : rule.regionId !== null ? 2 : 0) + (rule.revenueType !== null ? 1 : 0);
    let best: FiscalRule | null = null;
    for (const rule of this.rules) {
      if (rule.voided) continue;
      if (rule.revenueType !== null && rule.revenueType !== target.revenueType) continue;
      if (rule.regionId !== null && rule.regionId !== target.regionId && rule.regionId !== target.provinceId) continue;
      if (rule.effectiveFrom > target.period || (rule.effectiveTo !== null && rule.effectiveTo < target.period)) continue;
      if (!best || specificity(rule) > specificity(best)) best = rule;
    }
    return best;
  }
}

async function fetchRules(db: Queryable): Promise<FiscalRule[]> {
  const { rows } = await db.query(
    `SELECT ${RULE_COLUMNS} ${RULE_FROM}
      ORDER BY region.level NULLS FIRST, region.name NULLS FIRST, type.sort_order NULLS FIRST, rule.effective_from DESC`,
  );
  return rows as FiscalRule[];
}

/** National rules and those of the regions someone may see, their provinces included. */
export async function listRules(scope?: UserScope): Promise<FiscalRule[]> {
  const rules = await fetchRules(getPgPool());
  if (!scope || scope.unrestricted) return rules;
  const visible = new Set([...scope.regionIds, ...scope.provinceIds]);
  return rules.filter((rule) => rule.regionId === null || visible.has(rule.regionId));
}

export async function listRevenueTypes(db: Queryable = getPgPool()): Promise<RevenueType[]> {
  const { rows } = await db.query('SELECT code, name FROM revenue_types ORDER BY sort_order');
  return rows as RevenueType[];
}

let known: { codes: ReadonlySet<string>; readAt: number } | null = null;
/** Types only change with a migration, so they are looked up again at most once a minute. */
export async function areRevenueTypes(codes: readonly string[]): Promise<boolean> {
  const all = () => codes.every((code) => known!.codes.has(code));
  if (!known || (!all() && Date.now() - known.readAt > 60_000)) known = { codes: new Set((await listRevenueTypes()).map(({ code }) => code)), readAt: Date.now() };
  return all();
}

function sameScope(rule: FiscalRule, input: FiscalRuleInput): boolean {
  return rule.revenueType === input.revenueType && rule.regionId === input.regionId;
}

/** Rules that this service adds to go on with an interrupted one start their reason like this. */
const CONTINUATION = 'Lanjutan versi';

/** What adding a rule does to the ones with the same scope. */
interface RulePlan {
  /** In force when the new rule starts. */
  superseded: FiscalRule | null;
  /** It starts in the same month, so it was a mistake: it never applied. */
  voids: boolean;
  /** An automatic continuation of the superseded rule that the new one also covers. */
  dropped: FiscalRule | null;
  /** Applies again after a temporary rule. */
  resumes: { version: number; rate: number; from: string; to: string | null } | null;
}

function planRule(rules: readonly FiscalRule[], input: FiscalRuleInput): RulePlan {
  const live = rules.filter((rule) => !rule.voided && sameScope(rule, input));
  const superseded = live.find((rule) => rule.effectiveFrom <= input.effectiveFrom && (rule.effectiveTo === null || rule.effectiveTo >= input.effectiveFrom)) ?? null;
  if (!superseded) return { superseded, voids: false, dropped: null, resumes: null };
  const voids = superseded.effectiveFrom === input.effectiveFrom;
  const next = superseded.effectiveTo === null ? undefined
    : live.find((rule) => rule.effectiveFrom === addMonths(superseded.effectiveTo!, 1) && rule.reason.startsWith(CONTINUATION));
  const dropped = next && (input.effectiveTo === null || input.effectiveTo >= next.effectiveFrom) ? next : null;

  const last = dropped ?? superseded;
  if (input.effectiveTo === null || (last.effectiveTo !== null && last.effectiveTo <= input.effectiveTo)) return { superseded, voids, dropped, resumes: null };
  // A mistake must not come back later. What it had replaced does.
  const before = dropped ?? (voids ? live.find((rule) => rule.effectiveTo === addMonths(superseded.effectiveFrom, -1)) : superseded);
  if (!before && input.regionId === null && input.revenueType === null) {
    throw new AppError('Aturan nasional untuk semua jenis harus selalu ada. Kosongkan periode akhirnya', 409);
  }
  return {
    superseded, voids, dropped,
    resumes: before ? { version: before.version, rate: before.rate, from: addMonths(input.effectiveTo, 1), to: last.effectiveTo } : null,
  };
}

async function assertScopeExists(db: Queryable, input: FiscalRuleInput): Promise<void> {
  if (input.regionId) {
    const { rows } = await db.query('SELECT 1 FROM regions WHERE id = $1 AND level IN (1, 2)', [input.regionId]);
    if (rows.length === 0) throw new AppError('Wilayah tidak ditemukan', 404);
  }
  if (input.revenueType) {
    const { rows } = await db.query('SELECT 1 FROM revenue_types WHERE code = $1', [input.revenueType]);
    if (rows.length === 0) throw new AppError('Jenis penerimaan tidak dikenal', 400);
  }
}

/** What the provincial share of the last twelve reported months would have been under the new rule. */
export async function previewRule(input: FiscalRuleInput): Promise<FiscalRulePreview> {
  const pool = getPgPool();
  await assertScopeExists(pool, input);
  const rules = await fetchRules(pool);
  const { superseded, resumes } = planRule(rules, input);
  const candidate = { ...input, id: 'preview' } as FiscalRule;
  const before = new FiscalRuleBook(rules);
  const after = new FiscalRuleBook([...rules.filter((rule) => rule.id !== superseded?.id), candidate]);

  const to = currentPeriod();
  const from = addMonths(to, 1 - PREVIEW_MONTHS);
  const { rows } = await pool.query<{ region_id: string; province_id: string; revenue_type: string; gross: string }>(
    `SELECT f.region_id::text, r.parent_id::text AS province_id, f.revenue_type, SUM(f.gross_amount) AS gross
       FROM payment_facts f JOIN regions r ON r.id = f.region_id
      WHERE f.period BETWEEN ($1 || '-01')::date AND ($2 || '-01')::date
        AND ($3::uuid IS NULL OR f.region_id = $3 OR r.parent_id = $3)
        AND ($4::text IS NULL OR f.revenue_type = $4)
      GROUP BY 1, 2, 3`,
    [from, to, input.regionId, input.revenueType],
  );
  let gross = 0n;
  let currentShare = 0n;
  let newShare = 0n;
  const regions = new Set<string>();
  for (const row of rows) {
    const target = { regionId: row.region_id, provinceId: row.province_id, revenueType: row.revenue_type, period: input.effectiveFrom };
    // A more specific rule keeps deciding for some regions; those are not affected.
    if (after.resolve(target)?.id !== 'preview') continue;
    const amount = toSen(row.gross) ?? 0n;
    gross += amount;
    currentShare += shareOf(amount, before.resolve(target)?.rate ?? 0);
    newShare += shareOf(amount, input.rate);
    regions.add(row.region_id);
  }

  const existing = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM payment_facts f JOIN regions r ON r.id = f.region_id
      WHERE f.period >= ($1 || '-01')::date AND ($2::text IS NULL OR f.period <= ($2 || '-01')::date)
        AND ($3::uuid IS NULL OR f.region_id = $3 OR r.parent_id = $3) AND ($4::text IS NULL OR f.revenue_type = $4)`,
    [input.effectiveFrom, input.effectiveTo, input.regionId, input.revenueType],
  );

  return {
    supersedes: superseded,
    resumes: resumes && { from: resumes.from, rate: resumes.rate },
    estimate: {
      from,
      to,
      affectedRegions: regions.size,
      gross: fromSen(gross) ?? 0,
      currentShare: fromSen(currentShare) ?? 0,
      newShare: fromSen(newShare) ?? 0,
      difference: fromSen(newShare - currentShare) ?? 0,
    },
    // Stored payments keep the rule they were computed with.
    unchangedPayments: existing.rows[0]?.count ?? 0,
  };
}

/** Adds a rule and closes the one it takes over from, in one transaction. */
export async function createRule(input: FiscalRuleInput, actorId: string): Promise<{ rule: FiscalRule; superseded: FiscalRule | null }> {
  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    // Serialises changes so version numbers and the superseded rule stay consistent.
    await client.query('LOCK TABLE fiscal_rules IN SHARE ROW EXCLUSIVE MODE');
    await assertScopeExists(client, input);
    const rules = await fetchRules(client);
    const { superseded, voids, dropped, resumes } = planRule(rules, input);
    const version = Math.max(0, ...rules.filter((rule) => sameScope(rule, input)).map((rule) => rule.version)) + 1;
    const close = (rule: FiscalRule, voided: boolean) => client.query(
      `UPDATE fiscal_rules
          SET voided = $2, effective_to = CASE WHEN $2 THEN effective_to ELSE ($3 || '-01')::date END,
              ended_by = $4, ended_at = NOW(), end_reason = $5
        WHERE id = $1`,
      [rule.id, voided, addMonths(input.effectiveFrom, -1), actorId, `${voided ? 'Dibatalkan dan digantikan' : 'Digantikan'} oleh versi ${version}`],
    );
    if (superseded) await close(superseded, voids);
    if (dropped) await close(dropped, true);
    const insert = async (rate: number, from: string, to: string | null, ruleVersion: number, reason: string): Promise<string> => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO fiscal_rules (revenue_type, region_id, rate, effective_from, effective_to, version, reason, created_by)
         VALUES ($1, $2, $3, ($4 || '-01')::date, ($5 || '-01')::date, $6, $7, $8) RETURNING id::text`,
        [input.revenueType, input.regionId, rate.toFixed(5), from, to, ruleVersion, reason, actorId],
      );
      return inserted.rows[0].id;
    };
    const id = await insert(input.rate, input.effectiveFrom, input.effectiveTo, version, input.reason);
    if (resumes) await insert(resumes.rate, resumes.from, resumes.to, version + 1, `${CONTINUATION} ${resumes.version} setelah versi ${version} berakhir`);
    const { rows } = await client.query(`SELECT ${RULE_COLUMNS} ${RULE_FROM} WHERE rule.id = $1`, [id]);
    await client.query('COMMIT');
    return { rule: rows[0] as FiscalRule, superseded };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((error as { code?: string }).code === EXCLUSION_VIOLATION) {
      throw new AppError('Sudah ada aturan untuk wilayah dan jenis yang sama pada periode tersebut', 409);
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function endRule(ruleId: string, effectiveTo: string, reason: string, actorId: string): Promise<FiscalRule> {
  const pool = getPgPool();
  const { rows } = await pool.query(`SELECT ${RULE_COLUMNS} ${RULE_FROM} WHERE rule.id = $1`, [ruleId]);
  const rule = rows[0] as FiscalRule | undefined;
  if (!rule) throw new AppError('Aturan tidak ditemukan', 404);
  if (rule.regionId === null && rule.revenueType === null) {
    throw new AppError('Aturan nasional untuk semua jenis harus selalu ada. Buat versi baru untuk mengubahnya.', 409);
  }
  if (rule.effectiveTo !== null || rule.voided) throw new AppError('Aturan ini sudah memiliki tanggal berakhir', 409);
  if (effectiveTo < rule.effectiveFrom) throw new AppError('Periode akhir harus sesudah atau sama dengan periode awal', 400);
  const updated = await pool.query(
    `UPDATE fiscal_rules SET effective_to = ($2 || '-01')::date, ended_by = $3, ended_at = NOW(), end_reason = $4
      WHERE id = $1 AND effective_to IS NULL RETURNING id`,
    [ruleId, effectiveTo, actorId, reason],
  );
  if (updated.rows.length === 0) throw new AppError('Aturan telah diubah oleh orang lain; muat ulang', 409);
  const refreshed = await pool.query(`SELECT ${RULE_COLUMNS} ${RULE_FROM} WHERE rule.id = $1`, [ruleId]);
  return refreshed.rows[0] as FiscalRule;
}

export const fiscalRuleService = { listRules, listRevenueTypes, previewRule, createRule, endRule };
