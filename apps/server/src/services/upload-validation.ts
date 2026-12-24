import { DEFAULT_REVENUE_TYPE, type RevenueType } from '../types/revenue';
import { fromSen, toAmount, toSen } from '../utils/money';
import { currentPeriod } from '../utils/period';

import { FiscalRuleBook, listRevenueTypes, ratePercent, shareOf } from './fiscal-rule-service';
import { RegionDirectory, type DirectoryRegion } from './region-directory';
import { isBlankAmount, normalizePeriod, type ParsedUploadRow } from './upload-layout';

import type { PoolClient, Pool } from 'pg';

export { PERIOD_REGEX, normalizePeriod, type ParsedUploadRow } from './upload-layout';

/** Rounding in hand-made files may differ from ours by this share of gross (0.01%), and at least Rp 1. */
const TOLERANCE_DIVISOR = 10_000n;
const MAX_AMOUNT = 9_999_999_999_999.99;

type Queryable = Pick<Pool | PoolClient, 'query'>;

export interface UploadFinding {
  severity: 'error' | 'warning';
  code: string;
  column: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ValidatedUploadRow {
  input: ParsedUploadRow;
  provinceRegionId: string | null;
  regionId: string | null;
  regionLevel: number | null;
  regionCode: string | null;
  regionName: string | null;
  period: string | null;
  revenueType: string;
  source: string;
  fiscalRuleId: string | null;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  targetAmount: number | null;
  findings: UploadFinding[];
  /** The same figures are already stored; confirming this row changes nothing. */
  unchanged: boolean;
}

export interface ExistingPayment {
  source: string;
  gross: number | null;
  share: number | null;
  net: number | null;
  target: number | null;
}

/** Everything outside the rows themselves that decides whether they are valid. */
export interface UploadValidationContext {
  directory: RegionDirectory;
  rules: FiscalRuleBook;
  revenueTypes: readonly RevenueType[];
  lockedPeriods: ReadonlySet<string>;
  /** Payments already stored for the periods in the file, by `paymentKey()`. */
  existingPayments: ReadonlyMap<string, readonly ExistingPayment[]>;
  currentPeriod: string;
}

export function paymentKey(regionId: string, period: string, revenueType: string): string {
  return `${regionId}|${period}|${revenueType}`;
}

export function normalizeAlias(value: string): string {
  return value.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function loadValidationContext(db: Queryable, rows: readonly ParsedUploadRow[]): Promise<UploadValidationContext> {
  const periods = [...new Set(rows.map((row) => normalizePeriod(row.periodRaw)).filter((period): period is string => period !== null))];
  const directory = await RegionDirectory.load(db);
  const rules = await FiscalRuleBook.load(db);
  const revenueTypes = await listRevenueTypes(db);
  const locks = await db.query<{ period: string }>(
    `SELECT to_char(period, 'YYYY-MM') AS period FROM fiscal_period_locks WHERE to_char(period, 'YYYY-MM') = ANY($1::text[])`,
    [periods],
  );
  const payments = await db.query<Record<string, string>>(
    `SELECT p.region_id::text, to_char(p.period, 'YYYY-MM') AS period, p.revenue_type, p.source,
            p.gross_amount, p.share_amount, p.net_amount, p.target_amount
       FROM payments p WHERE p.period = ANY(SELECT (value || '-01')::date FROM unnest($1::text[]) AS value)`,
    [periods],
  );
  const existingPayments = new Map<string, ExistingPayment[]>();
  for (const row of payments.rows) {
    const key = paymentKey(row.region_id, row.period, row.revenue_type);
    existingPayments.set(key, [
      ...(existingPayments.get(key) ?? []),
      { source: row.source, gross: toAmount(row.gross_amount), share: toAmount(row.share_amount), net: toAmount(row.net_amount), target: toAmount(row.target_amount) },
    ]);
  }
  return { directory, rules, revenueTypes, lockedPeriods: new Set(locks.rows.map((row) => row.period)), existingPayments, currentPeriod: currentPeriod() };
}

/**
 * Reads an amount the way it is written in Indonesia: "." groups thousands and
 * "," starts the decimals. A cell that already holds a number is taken as is.
 * Null when the text is not an amount.
 */
export function parseCurrency(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  if (value === null || value === undefined || value instanceof Date) return null;
  let raw = String(value).trim().replace(/^(-?)\s*(?:rp|idr)\.?\s*/i, '$1').replace(/[\s\u00a0]/g, '');
  raw = raw.replace(/[,.][-–—]+$/, ''); // "Rp 1.500.000,-"
  if (/^\(.*\)$/.test(raw)) raw = `-${raw.slice(1, -1)}`;
  if (!/^[+-]?\d[\d.,]*$/.test(raw)) return null;

  const separators = raw.replace(/[^.,]/g, '');
  const last = separators.slice(-1);
  const groupsOfThree = (separator: string) => new RegExp(`^[+-]?\\d{1,3}(\\${separator}\\d{3})+$`).test(raw);
  if (separators.includes('.') && separators.includes(',')) {
    const other = last === ',' ? '.' : ',';
    // The decimal separator occurs once and last; the rest must be proper groups.
    if (separators.split(last).length !== 2) return null;
    const [whole, decimals] = raw.split(last);
    if (!new RegExp(`^[+-]?\\d{1,3}(\\${other}\\d{3})+$`).test(whole) || !/^\d*$/.test(decimals)) return null;
    raw = `${whole.split(other).join('')}.${decimals}`;
  } else if (separators) {
    if (groupsOfThree(last)) raw = raw.split(last).join('');
    else if (separators.length === 1) raw = raw.replace(last, '.');
    else return null; // "1.23.45" is a typing error, not an amount.
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

export function resolveRevenueType(value: string, types: readonly RevenueType[]): string | null {
  const key = normalizeAlias(value);
  if (!key) return DEFAULT_REVENUE_TYPE;
  const aliases: Record<string, string> = { pbb: 'pbb_p2', pbbp2: 'pbb_p2', pajakkendaraanbermotor: 'pkb', beabaliknamakendaraanbermotor: 'bbnkb' };
  const wanted = aliases[key] ?? key;
  return types.find((type) => normalizeAlias(type.code) === normalizeAlias(wanted) || normalizeAlias(type.name) === key)?.code ?? null;
}

const COLUMN_LABELS: Record<string, string> = {
  gross_amount: 'Nominal bruto', share_amount: 'Bagian provinsi', net_amount: 'Nominal netto', target_amount: 'Target',
};

function parseField(value: unknown, column: string, findings: UploadFinding[]): number | null {
  if (isBlankAmount(value)) return null;
  const label = COLUMN_LABELS[column];
  // "Nihil" is how reports state that nothing was collected: a reported zero.
  if (typeof value === 'string' && /^nihil$/i.test(value.trim())) return 0;
  const parsed = parseCurrency(value);
  if (parsed === null) {
    findings.push({ severity: 'error', code: 'invalid_number', column, message: `${label} "${String(value).slice(0, 60)}" bukan angka yang valid` });
    return null;
  }
  if (parsed < 0) findings.push({ severity: 'error', code: 'negative_amount', column, message: `${label} tidak boleh negatif` });
  if (parsed > MAX_AMOUNT) findings.push({ severity: 'error', code: 'amount_too_large', column, message: `${label} terlalu besar` });
  return parsed;
}

function tolerance(grossSen: bigint): bigint {
  const relative = grossSen / TOLERANCE_DIVISOR;
  return relative > 100n ? relative : 100n;
}

function differs(left: bigint, right: bigint, limit: bigint): boolean {
  const difference = left - right;
  return (difference < 0n ? -difference : difference) > limit;
}

export function validateUploadRow(context: UploadValidationContext, input: ParsedUploadRow): ValidatedUploadRow {
  const { directory } = context;
  const findings: UploadFinding[] = [];
  const add = (severity: UploadFinding['severity'], code: string, column: string, message: string, details?: Record<string, unknown>) =>
    findings.push({ severity, code, column, message, ...(details ? { details } : {}) });

  // ── Region ────────────────────────────────────────────────────────────────
  let province: DirectoryRegion | null = null;
  if (input.provinceRaw) {
    const matches = directory.findByName(input.provinceRaw, { level: 1 });
    if (matches.length === 1) province = matches[0];
    else if (matches.length === 0) add('error', 'unknown_province', 'province', `Provinsi '${input.provinceRaw}' tidak ditemukan`);
    else add('error', 'ambiguous_province', 'province', `Provinsi '${input.provinceRaw}' tidak unik`);
  }

  let region: DirectoryRegion | null = null;
  const code = input.codeBpsRaw || input.regionIdRaw;
  if (code) {
    region = input.codeBpsRaw ? directory.findByCode(input.codeBpsRaw) : directory.get(input.regionIdRaw);
    if (!region) {
      add('error', 'unknown_region', 'code_bps', `Wilayah dengan kode BPS '${code}' tidak ditemukan`);
    } else if (input.regionRaw && !directory.findByName(input.regionRaw).some((candidate) => candidate.id === region?.id)) {
      // BPS and Kemendagri give the same digits to different places, so a code
      // alone is not proof of which region the operator meant.
      add('error', 'code_name_mismatch', 'code_bps', `Kode ${region.code} adalah ${region.name}, bukan '${input.regionRaw}'. Perbaiki kode atau nama wilayah.`);
    }
  } else if (input.regionRaw) {
    const matches = directory.findByName(input.regionRaw, { provinceId: province?.id });
    // Without "Kota"/"Kabupaten", a province and a city can share a name; rows describe kabupaten/kota.
    const regencies = matches.filter((candidate) => candidate.level === 2);
    const candidates = regencies.length > 0 ? regencies : matches;
    if (candidates.length === 1) region = candidates[0];
    else if (candidates.length === 0) add('error', 'unknown_region', 'region', `Wilayah '${input.regionRaw}' tidak ditemukan`);
    else add('error', 'ambiguous_region', 'region', `Wilayah '${input.regionRaw}' tidak unik: ${candidates.map((match) => match.name).join(' atau ')}?`);
  } else if (province) {
    region = province;
  } else if (!input.provinceRaw) {
    add('error', 'unknown_region', 'region', 'Nama atau kode wilayah wajib diisi');
  }
  if (region?.level === 1) {
    // A province's figure is the sum of its kabupaten/kota; a separate row would be counted nowhere or twice.
    add('error', 'province_level_row', 'region', `${region.name} adalah provinsi. Isi setoran per kabupaten/kota.`);
  }
  if (region && province && !directory.isWithin(region.id, province.id)) {
    add('error', 'province_region_mismatch', 'province', `${region.name} tidak berada di provinsi ${province.name}`);
  }

  // ── Period, type, source ──────────────────────────────────────────────────
  const period = normalizePeriod(input.periodRaw);
  if (!period) add('error', 'invalid_period', 'period', 'Periode harus berupa bulan, misalnya 2026-01 atau "Januari 2026"');
  else if (context.lockedPeriods.has(period)) add('error', 'locked_period', 'period', `Periode ${period} telah dikunci oleh admin`);
  else if (period > context.currentPeriod) add('warning', 'future_period', 'period', 'Periode berada di masa depan');

  // "jenis_penerimaan" of older templates holds a source such as "PAD", which is not a type.
  const typeIsSource = input.revenueTypeRaw !== '' && input.revenueTypeRaw === input.sourceRaw;
  const resolvedType = resolveRevenueType(input.revenueTypeRaw, context.revenueTypes);
  if (!resolvedType && !typeIsSource) {
    add('error', 'unknown_revenue_type', 'revenue_type', `Jenis penerimaan '${input.revenueTypeRaw}' tidak dikenal. Pilihan: ${context.revenueTypes.map((type) => type.name).join(', ')}.`);
  }
  const revenueType = resolvedType ?? DEFAULT_REVENUE_TYPE;
  if (!input.sourceRaw) add('error', 'missing_source', 'source', 'Sumber wajib diisi');

  // ── Amounts ───────────────────────────────────────────────────────────────
  const grossAmount = parseField(input.grossRaw, 'gross_amount', findings);
  let shareAmount = parseField(input.shareRaw, 'share_amount', findings);
  let netAmount = parseField(input.netRaw, 'net_amount', findings);
  const targetAmount = parseField(input.targetRaw, 'target_amount', findings);
  const grossSen = toSen(grossAmount);

  const rule = region && period
    ? context.rules.resolve({ regionId: region.id, provinceId: region.parentId, revenueType, period })
    : null;
  if (region && period && !rule) {
    add('error', 'no_fiscal_rule', 'share_amount', `Tidak ada aturan bagian provinsi yang berlaku untuk ${period}. Minta admin menambahkannya.`);
  }
  if (grossSen !== null && rule) {
    const expected = shareOf(grossSen, rule.rate);
    if (shareAmount === null) shareAmount = fromSen(expected);
    else if (differs(toSen(shareAmount)!, expected, tolerance(grossSen))) {
      add('warning', 'share_calculation_mismatch', 'share_amount', `Bagian provinsi berbeda dari ${ratePercent(rule.rate)} nilai bruto`, {
        expected: fromSen(expected), provided: shareAmount, rate: rule.rate,
      });
    }
  }
  if (grossSen !== null && shareAmount !== null) {
    const expected = grossSen - toSen(shareAmount)!;
    if (expected < 0n) add('error', 'share_exceeds_gross', 'share_amount', 'Bagian provinsi melebihi nilai bruto');
    else if (netAmount === null) netAmount = fromSen(expected);
    else if (differs(toSen(netAmount)!, expected, tolerance(grossSen))) {
      add('warning', 'net_calculation_mismatch', 'net_amount', 'Pendapatan bersih berbeda dari nilai bruto dikurangi bagian provinsi', {
        expected: fromSen(expected), provided: netAmount,
      });
    }
  }
  if (grossAmount === null && !findings.some((finding) => finding.code === 'invalid_number' && finding.column === 'gross_amount')) {
    add('warning', 'missing_amount', 'gross_amount', 'Nominal kosong; baris dicatat sebagai laporan belum masuk');
  }

  // ── What is already stored ────────────────────────────────────────────────
  let source = input.sourceRaw;
  let unchanged = false;
  if (region && period && grossAmount !== null) {
    const stored = context.existingPayments.get(paymentKey(region.id, period, revenueType)) ?? [];
    const same = stored.find((payment) => payment.source.toLowerCase() === source.toLowerCase());
    if (same) {
      source = same.source;
      unchanged = same.gross === grossAmount && same.share === shareAmount && same.net === netAmount && same.target === targetAmount;
      if (!unchanged) {
        add('warning', 'duplicate_overwrite', 'region', 'Data untuk wilayah, periode, jenis, dan sumber ini sudah ada dan akan ditimpa', {
          existingGross: same.gross, newGross: grossAmount,
        });
      }
    } else if (stored.length > 0 && source) {
      add('warning', 'other_source_exists', 'source', `Sudah ada data dari sumber '${stored.map((payment) => payment.source).join("', '")}' untuk wilayah, periode, dan jenis yang sama; nilainya akan dijumlahkan`);
    }
  }

  return {
    input,
    provinceRegionId: province?.id ?? (region?.level === 1 ? region.id : region?.parentId ?? null),
    regionId: region?.id ?? null,
    regionLevel: region?.level ?? null,
    regionCode: region?.code ?? null,
    regionName: region?.name ?? null,
    period,
    revenueType,
    source,
    fiscalRuleId: rule?.id ?? null,
    grossAmount,
    shareAmount,
    netAmount,
    targetAmount,
    findings,
    unchanged,
  };
}

function rowIdentity(row: ValidatedUploadRow): string | null {
  return row.regionId && row.period ? `${paymentKey(row.regionId, row.period, row.revenueType)}|${row.source.toLowerCase()}` : null;
}

/** Validates every row, including against the others in the same file. */
export function validateUploadRows(context: UploadValidationContext, inputs: readonly ParsedUploadRow[]): ValidatedUploadRow[] {
  const firstRow = new Map<string, ParsedUploadRow>();
  return inputs.map((input) => {
    const row = validateUploadRow(context, input);
    const identity = rowIdentity(row);
    if (!identity) return row;
    const first = firstRow.get(identity);
    if (!first) {
      firstRow.set(identity, input);
      return row;
    }
    row.findings.push({
      severity: 'error',
      code: 'duplicate_in_file',
      column: 'region',
      message: `${row.regionName} periode ${row.period} sudah ada di ${first.location ?? `baris ${first.rowNumber}`}. Hapus atau perbaiki salah satunya.`,
    });
    return row;
  });
}
