import { DEFAULT_REVENUE_TYPE, type RevenueType } from '../types/revenue';
import { fromSen, toAmount, toSen } from '../utils/money';
import { currentPeriod } from '../utils/period';

import { FiscalRuleBook, listRevenueTypes, ratePercent, shareOf } from './fiscal-rule-service';
import { RegionDirectory, type DirectoryRegion } from './region-directory';
import { otherLevies, qualifierIn, typeOfHeading, typesMentioned } from './revenue-type-names';
import { AMBIGUOUS_AMOUNT, MERGED_AMOUNT, UNCALCULATED_FORMULA, isBlankAmount, parseCurrency } from './upload-amount';
import { DEFAULT_SOURCE, normalizePeriod, type ParsedUploadRow } from './upload-layout';

import type { PoolClient, Pool } from 'pg';

export { parseCurrency } from './upload-amount';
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
  /** About a region that the uploader may not work on. */
  outsideScope: boolean;
}

export interface ExistingPayment {
  source: string;
  gross: number | null;
  share: number | null;
  net: number | null;
  published: boolean;
}

/** Everything outside the rows themselves that decides whether they are valid. */
export interface UploadValidationContext {
  directory: RegionDirectory;
  rules: FiscalRuleBook;
  revenueTypes: readonly RevenueType[];
  lockedPeriods: ReadonlySet<string>;
  /** Payments already stored for the periods in the file, by `paymentKey()`. */
  existingPayments: ReadonlyMap<string, readonly ExistingPayment[]>;
  /** Registered targets for the periods in the file, by `paymentKey()`. */
  existingTargets: ReadonlyMap<string, number>;
  currentPeriod: string;
  /** The regions the uploader may work on; null for all. Nothing stored about others may show in the findings. */
  scope?: ReadonlySet<string> | null;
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
  const payments = await db.query<Record<string, string> & { is_published: boolean }>(
    `SELECT f.region_id::text, to_char(f.period, 'YYYY-MM') AS period, f.revenue_type, f.source,
            f.gross_amount, f.share_amount, f.net_amount, f.is_published
       FROM payment_facts f WHERE f.period = ANY(SELECT (value || '-01')::date FROM unnest($1::text[]) AS value)`,
    [periods],
  );
  const targets = await db.query<Record<string, string>>(
    `SELECT region_id::text, to_char(period, 'YYYY-MM') AS period, revenue_type, target
       FROM revenue_targets WHERE period = ANY(SELECT (value || '-01')::date FROM unnest($1::text[]) AS value)`,
    [periods],
  );
  const existingPayments = new Map<string, ExistingPayment[]>();
  for (const row of payments.rows) {
    const key = paymentKey(row.region_id, row.period, row.revenue_type);
    existingPayments.set(key, [
      ...(existingPayments.get(key) ?? []),
      { source: row.source, gross: toAmount(row.gross_amount), share: toAmount(row.share_amount), net: toAmount(row.net_amount), published: row.is_published },
    ]);
  }
  return {
    directory,
    rules,
    revenueTypes,
    lockedPeriods: new Set(locks.rows.map((row) => row.period)),
    existingPayments,
    existingTargets: new Map(targets.rows.map((row) => [paymentKey(row.region_id, row.period, row.revenue_type), toAmount(row.target)!])),
    currentPeriod: currentPeriod(),
  };
}

export function resolveRevenueType(value: string, types: readonly RevenueType[]): string | null {
  const key = normalizeAlias(value);
  if (!key) return DEFAULT_REVENUE_TYPE;
  const wanted = typeOfHeading(value);
  return types.find((type) => type.code === wanted || normalizeAlias(type.code) === key || normalizeAlias(type.name) === key)?.code ?? null;
}

/** What the first template called `jenis_penerimaan`: where the money was booked, not a type. */
const LEGACY_SOURCES = new Set(['pad', 'pendapatanaslidaerah', 'setoran', 'lainnya', 'lainlain', 'danaperimbangan']);

const COLUMN_LABELS: Record<string, string> = {
  gross_amount: 'Nominal bruto', share_amount: 'Bagian provinsi', net_amount: 'Nominal netto', target_amount: 'Target',
};

function parseField(value: unknown, column: string, findings: UploadFinding[]): number | null {
  if (isBlankAmount(value)) return null;
  const label = COLUMN_LABELS[column];
  // "Nihil" is how reports state that nothing was collected: a reported zero.
  if (typeof value === 'string' && /^nihil[\s.*)]*$/i.test(value.trim())) return 0;
  if (value === MERGED_AMOUNT) {
    findings.push({ severity: 'error', code: 'merged_amount', column, message: `${label} berada di sel gabungan yang mencakup beberapa wilayah atau bulan. Isi nilai baris ini.` });
    return null;
  }
  if (value === UNCALCULATED_FORMULA) {
    findings.push({ severity: 'error', code: 'uncalculated_formula', column, message: `${label} berupa rumus tanpa hasil. Buka berkas di Excel, simpan, lalu unggah lagi, atau isi nilainya di sini.` });
    return null;
  }
  if (value === AMBIGUOUS_AMOUNT) {
    findings.push({ severity: 'error', code: 'ambiguous_amount', column, message: `${label} dapat dibaca dengan dua cara, misalnya 1,234 sebagai 1.234 atau satu koma dua. Tulis nilai lengkapnya dalam rupiah.` });
    return null;
  }
  const parsed = parseCurrency(value);
  if (parsed === null) {
    findings.push({ severity: 'error', code: 'invalid_number', column, message: `${label} "${String(value).slice(0, 60)}" bukan angka yang valid` });
    return null;
  }
  if (parsed < 0) findings.push({ severity: 'error', code: 'negative_amount', column, message: `${label} tidak boleh negatif` });
  if (Math.abs(parsed) > MAX_AMOUNT) {
    findings.push({ severity: 'error', code: 'amount_too_large', column, message: `${label} terlalu besar` });
    return null;
  }
  return parsed;
}

function rupiah(value: number | null): string {
  return value === null ? 'kosong' : `Rp ${value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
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

  if (input.problem) add('error', 'malformed_row', 'gross_amount', input.problem);
  for (const notice of input.notices ?? []) add('warning', notice.code, notice.column, notice.message);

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
    } else if (!input.regionRaw) {
      add('warning', 'region_by_code_only', 'code_bps', `Berkas tidak memuat nama wilayah. Kode ${region.code} menurut BPS adalah ${region.name}; kode Kemendagri dapat berarti wilayah lain.`);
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
  const typeIsSource = input.revenueTypeRaw !== '' && input.revenueTypeRaw === input.sourceRaw && LEGACY_SOURCES.has(normalizeAlias(input.sourceRaw));
  let resolvedType = resolveRevenueType(input.revenueTypeRaw, context.revenueTypes);
  if (!input.revenueTypeRaw) {
    // The nearest block of titles that names a type decides: a table's own heading before the sheet's.
    const hint = (input.typeHints ?? []).find((title) => typesMentioned(title).length > 0 || otherLevies(title).length > 0) ?? '';
    const lines = hint.split('\n');
    const mentioned = [...new Set(lines.flatMap(typesMentioned))];
    // Another levy counts when it shares the line with the type, or when no line names a type.
    const others = [...new Set(lines.filter((line) => mentioned.length === 0 || typesMentioned(line).length > 0).flatMap(otherLevies))];
    const type = mentioned.length === 1 && others.length === 0 ? context.revenueTypes.find((candidate) => candidate.code === mentioned[0]) : undefined;
    const qualifier = qualifierIn(hint);
    if (type) {
      // Each row shows its type, so a plain title needs no approval.
      resolvedType = type.code;
      if (qualifier) add('warning', 'type_from_title', 'revenue_type', `Judul menyebut ${qualifier} ${type.name}. Pastikan angkanya penerimaan ${type.name}; bila bukan, jangan simpan berkas ini`);
    } else if (others.length > 0) {
      add('warning', 'type_unclear', 'revenue_type', `Judul menyebut ${others.join(', ')}, yang belum menjadi jenis tersendiri di Petakeu. Nominal disimpan sebagai Setoran; pilih jenis lain bila keliru`);
    } else if (mentioned.length > 1) {
      add('warning', 'type_unclear', 'revenue_type', 'Judul menyebut beberapa jenis penerimaan, sehingga nominal disimpan sebagai Setoran. Pilih jenisnya bila hanya untuk satu jenis');
    }
  }
  if (!resolvedType && !typeIsSource) {
    add('error', 'unknown_revenue_type', 'revenue_type', `Jenis penerimaan '${input.revenueTypeRaw}' tidak dikenal. Pilihan: ${context.revenueTypes.map((type) => type.name).join(', ')}.`);
  }
  const revenueType = resolvedType ?? DEFAULT_REVENUE_TYPE;

  // ── Amounts ───────────────────────────────────────────────────────────────
  const grossAmount = parseField(input.grossRaw, 'gross_amount', findings);
  let shareAmount = parseField(input.shareRaw, 'share_amount', findings);
  let netAmount = parseField(input.netRaw, 'net_amount', findings);
  const targetAmount = parseField(input.targetRaw, 'target_amount', findings);
  const grossSen = toSen(grossAmount);

  const outsideScope = region !== null && Boolean(context.scope) && !context.scope!.has(region.id);
  if (outsideScope) add('error', 'outside_scope', 'region', `${region!.name} di luar wilayah yang boleh Anda unggah`);
  const rule = region && period && !outsideScope
    ? context.rules.resolve({ regionId: region.id, provinceId: region.parentId, revenueType, period })
    : null;
  if (region && period && !rule && !outsideScope) {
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
  // ── What is already stored ────────────────────────────────────────────────
  let source = input.sourceRaw || DEFAULT_SOURCE;
  let unchanged = false;
  if (region && period && !outsideScope) {
    const key = paymentKey(region.id, period, revenueType);
    const stored = context.existingPayments.get(key) ?? [];
    // Old data can hold "PAD" and "pad" side by side, so an exact match goes first.
    const same = stored.find((payment) => payment.source === source)
      ?? stored.find((payment) => payment.source.toLowerCase() === source.toLowerCase());
    const storedTarget = context.existingTargets.get(key) ?? null;
    const sameTarget = targetAmount === null || targetAmount === storedTarget;
    if (!sameTarget && storedTarget !== null) {
      add('warning', 'target_overwrite', 'target_amount', `Target ${rupiah(storedTarget)} akan diganti menjadi ${rupiah(targetAmount)}`);
    }
    if (grossAmount === null) {
      if (!input.targetsOnly && !findings.some((finding) => finding.severity === 'error' && finding.column === 'gross_amount')) {
        add('warning', 'missing_amount', 'gross_amount', same
          ? `Nominal kosong; ${rupiah(same.gross)} yang sudah tersimpan tidak berubah`
          : 'Nominal kosong; wilayah ini tetap tercatat belum lapor');
      }
    } else if (same) {
      source = same.source;
      const sameAmounts = same.gross === grossAmount && same.share === shareAmount && same.net === netAmount;
      unchanged = sameAmounts && sameTarget;
      if (!sameAmounts) {
        add('warning', 'duplicate_overwrite', 'region',
          `Data untuk wilayah, periode, jenis, dan sumber ini sudah ada dan akan ditimpa${same.published ? '. Publik tetap melihat angka lama sampai perubahan ini dipublikasikan' : ''}`,
          { existingGross: same.gross, newGross: grossAmount });
      }
    } else if (stored.length > 0) {
      add('warning', 'other_source_exists', 'source', `Sudah ada data dari sumber '${stored.map((payment) => payment.source).join("', '")}' untuk wilayah, periode, dan jenis yang sama; nilainya akan dijumlahkan`);
    }
    // "Setoran" without a type may well be the sum of the types, or the other way round.
    const related = context.revenueTypes.filter((type) =>
      (type.code === DEFAULT_REVENUE_TYPE) !== (revenueType === DEFAULT_REVENUE_TYPE) && context.existingPayments.has(paymentKey(region!.id, period, type.code)));
    if (grossAmount !== null && related.length > 0 && stored.length === 0) {
      add('warning', 'total_beside_types', 'revenue_type', revenueType === DEFAULT_REVENUE_TYPE
        ? `Sudah ada data ${related.map((type) => type.name).join(', ')} untuk wilayah dan periode ini. Setoran tanpa jenis akan dijumlahkan dengannya, padahal mungkin sudah mencakupnya`
        : 'Sudah ada data Setoran tanpa jenis untuk wilayah dan periode ini. Nilai jenis ini akan dijumlahkan dengannya, padahal mungkin sudah termasuk di dalamnya');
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
    outsideScope,
  };
}

const TINY_AMOUNT = 1_000_000;

/** A month of regional revenue is never below a million rupiah everywhere; the file probably counts in thousands or millions. */
function warnAboutTinyAmounts(rows: readonly ValidatedUploadRow[], field: 'grossAmount' | 'targetAmount'): void {
  const positive = rows.filter((row) => (row[field] ?? 0) > 0);
  if (positive.some((row) => row[field]! >= TINY_AMOUNT) || positive.every((row) => row.unchanged)) return;
  for (const row of positive) {
    row.findings.push({
      severity: 'warning',
      code: 'amounts_tiny',
      column: field === 'grossAmount' ? 'gross_amount' : 'target_amount',
      message: `Semua ${field === 'grossAmount' ? 'nominal' : 'target'} di berkas ini di bawah Rp 1 juta. Bila berkasnya dalam ribuan atau jutaan rupiah, batalkan, tulis satuannya di atas tabel (misalnya "dalam jutaan rupiah"), lalu unggah lagi`,
    });
  }
}

/** Validates every row, including against the others in the same file. */
export function validateUploadRows(context: UploadValidationContext, inputs: readonly ParsedUploadRow[]): ValidatedUploadRow[] {
  const firstRow = new Map<string, ParsedUploadRow>();
  const firstTarget = new Map<string, ValidatedUploadRow>();
  const place = (input: ParsedUploadRow) => input.location ?? `baris ${input.rowNumber}`;
  const rows = inputs.map((input) => validateUploadRow(context, input));
  warnAboutTinyAmounts(rows, 'grossAmount');
  warnAboutTinyAmounts(rows, 'targetAmount');
  const typed = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.regionId || row.grossAmount === null || row.revenueType === DEFAULT_REVENUE_TYPE) continue;
    const place = `${row.regionId}|${row.period}`;
    typed.set(place, (typed.get(place) ?? new Set()).add(row.revenueType));
  }
  return rows.map((row) => {
    const { input } = row;
    if (!row.regionId || !row.period) return row;
    const types = typed.get(`${row.regionId}|${row.period}`);
    if (types && row.revenueType === DEFAULT_REVENUE_TYPE && row.grossAmount !== null) {
      const names = context.revenueTypes.filter((type) => types.has(type.code)).map((type) => type.name).join(', ');
      row.findings.push({
        severity: input.revenueTypeRaw ? 'warning' : 'error',
        code: 'total_beside_types',
        column: 'revenue_type',
        message: input.revenueTypeRaw
          ? `Berkas ini juga memuat ${names} untuk wilayah dan bulan yang sama; semuanya akan dijumlahkan`
          : `Berkas ini juga memuat ${names} untuk wilayah dan bulan yang sama. Baris tanpa jenis ini tampak sebagai jumlahnya dan akan terhitung dua kali. Abaikan baris ini atau pilih jenisnya.`,
      });
    }
    const key = paymentKey(row.regionId, row.period, row.revenueType);
    const sourceKey = `${key}|${row.source.toLowerCase()}`;
    const first = firstRow.get(sourceKey);
    if (input.targetsOnly && row.grossAmount === null) {
      // A table of targets beside one of revenue: two halves of the same figures.
    } else if (first) {
      row.findings.push({
        severity: 'error',
        code: 'duplicate_in_file',
        column: 'region',
        message: `${row.regionName} periode ${row.period} sudah ada di ${place(first)}. Hapus atau perbaiki salah satunya.`,
      });
    } else firstRow.set(sourceKey, input);

    // A region has one target per month and type, whatever the number of sources.
    const target = firstTarget.get(key);
    if (row.targetAmount !== null && target && target.targetAmount !== row.targetAmount) {
      row.findings.push({
        severity: 'error',
        code: 'target_conflict',
        column: 'target_amount',
        message: `Target ${row.regionName} periode ${row.period} berbeda dari ${place(target.input)}. Samakan, atau kosongkan salah satunya.`,
      });
    } else if (row.targetAmount !== null) firstTarget.set(key, row);
    return row;
  });
}

/** Errors that come from the repetition itself. Any other means that a row could not be read, so nobody knows what it repeats. */
const ERRORS_OF_REPEATS = new Set(['duplicate_in_file', 'total_beside_types', 'target_conflict', 'locked_period']);

/**
 * Sheets that only repeat others, such as "REKAP" beside a sheet for every month
 * or type: each of their amounts is the same as, or the sum of, amounts elsewhere.
 * Equal amounts alone do not make a repeat: two instalments may be equal. Then the
 * sheet has to be called a summary, or has to add up several others.
 */
export function repeatedSheets(rows: readonly ValidatedUploadRow[]): Map<string, number> {
  const bySheet = new Map<string, ValidatedUploadRow[]>();
  for (const row of rows) if (row.input.sheet) bySheet.set(row.input.sheet, [...(bySheet.get(row.input.sheet) ?? []), row]);
  const repeats = new Map<string, number>();
  if (bySheet.size < 2) return repeats;
  const isSummary = (sheet: string) => /rekap|ringkas|total|gabung|summary/i.test(sheet);
  const order = [...bySheet.keys()].reverse().sort((a, b) => Number(isSummary(b)) - Number(isSummary(a)));
  const placeOf = (row: ValidatedUploadRow) => `${row.regionId}|${row.period}`;
  const keyOf = (row: ValidatedUploadRow) => `${paymentKey(row.regionId!, row.period!, row.revenueType)}|${row.source.toLowerCase()}`;

  for (const sheet of order) {
    const exact = new Map<string, number>();
    const sums = new Map<string, { total: bigint; parts: number }>();
    for (const [other, others] of bySheet) {
      if (other === sheet || repeats.has(other)) continue;
      for (const row of others) {
        if (!row.regionId || !row.period || row.grossAmount === null) continue;
        exact.set(keyOf(row), row.grossAmount);
        for (const place of [placeOf(row), `${placeOf(row)}|${row.source.toLowerCase()}`]) {
          const { total, parts } = sums.get(place) ?? { total: 0n, parts: 0 };
          sums.set(place, { total: total + toSen(row.grossAmount)!, parts: parts + 1 });
        }
      }
    }
    const own = bySheet.get(sheet)!;
    const amounts = own.filter((row) => row.grossAmount !== null);
    const covered = own.every((row) => {
      if (row.targetAmount !== null || row.findings.some((finding) => finding.severity === 'error' && !ERRORS_OF_REPEATS.has(finding.code))) return false;
      if (row.grossAmount === null) return true;
      if (!row.regionId || !row.period) return false;
      if (isSummary(sheet) && exact.get(keyOf(row)) === row.grossAmount) return true;
      // A summary seldom names a source and then covers all of them.
      return row.revenueType === DEFAULT_REVENUE_TYPE && [`${placeOf(row)}|${row.source.toLowerCase()}`, ...(row.source === DEFAULT_SOURCE ? [placeOf(row)] : [])].some((place) => {
        const sum = sums.get(place);
        return sum !== undefined && (sum.parts > 1 || isSummary(sheet)) && sum.total === toSen(row.grossAmount);
      });
    });
    if (amounts.length > 0 && covered) repeats.set(sheet, amounts.length);
  }
  return repeats;
}
