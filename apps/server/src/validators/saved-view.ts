import { z } from 'zod';

import { COMPARISON_MODES } from '../types/comparison';
import { SAVED_VIEW_PAGES, SAVED_VIEW_VISIBILITIES, type SavedViewPage, type SavedViewParams } from '../types/saved-view';
import { AppError } from '../utils/app-error';
import { PERIOD_PATTERN } from '../utils/period';

export const SAVED_VIEW_NAME_MAX_LENGTH = 80;

const periodParam = z.string().regex(PERIOD_PATTERN, 'Periode harus berformat YYYY-MM');
// `from`/`to` may be empty on /analytics ("no bound").
const optionalBoundParam = z.union([periodParam, z.literal('')]);

/** Revenue types, comma-separated; absent means every type. */
const jenisParam = z
  .string()
  .max(200)
  .regex(/^[a-z][a-z0-9_]{0,31}(,[a-z][a-z0-9_]{0,31})*$/, 'jenis must be a comma-separated list of revenue types');

/** /map keeps `period`, `jenis` and the selected `region` name in its URL. */
export const mapViewParamsSchema = z
  .object({
    period: periodParam.optional(),
    region: z.string().trim().min(1).max(200).optional(),
    jenis: jenisParam.optional(),
    level: z.enum(['1', '2']).optional(),
    parent: z.uuid().optional(),
    view: z.enum(['peta', 'tabel']).optional(),
    cmp: z.enum(COMPARISON_MODES).optional(),
  })
  .strict();

/** /analytics filters, mirroring the web `ANALYTICS_PARAM_KEYS` plus `period`. */
export const analyticsViewParamsSchema = z
  .object({
    period: periodParam.optional(),
    from: optionalBoundParam.optional(),
    to: optionalBoundParam.optional(),
    prov: z
      .string()
      .max(100 * 65)
      .regex(/^[0-9A-Za-z_,-]*$/, 'prov must be a comma-separated list of region ids')
      .optional(),
    rank: z.enum(['total', 'average_monthly', 'monthly_average', 'target_achievement', 'growth', 'surplus', 'deficit']).optional(),
    basis: z.enum(['gross', 'share', 'net']).optional(),
    jenis: jenisParam.optional(),
    cmp: z.enum(COMPARISON_MODES).optional(),
  })
  .strict();

const savedViewName = z
  .string({ error: 'Nama tampilan wajib diisi' })
  .trim()
  .min(1, 'Nama tampilan wajib diisi')
  .max(SAVED_VIEW_NAME_MAX_LENGTH, `Nama tampilan paling panjang ${SAVED_VIEW_NAME_MAX_LENGTH} karakter`);
const visibility = z.enum(SAVED_VIEW_VISIBILITIES, { error: 'Pilih pribadi atau tim' });

const PARAMS = { map: mapViewParamsSchema, analytics: analyticsViewParamsSchema };

/** The filters that belong to the page, or a 400. */
export function savedViewParams(page: SavedViewPage, params: unknown): SavedViewParams {
  const parsed = PARAMS[page].safeParse(params);
  if (!parsed.success) throw new AppError('Filter tampilan tidak valid', 400, z.flattenError(parsed.error));
  return JSON.parse(JSON.stringify(parsed.data)) as SavedViewParams;
}

export const savedViewCreateSchema = z.strictObject({
  page: z.enum(SAVED_VIEW_PAGES, { error: 'Halaman tampilan tidak dikenal' }),
  name: savedViewName,
  params: z.record(z.string(), z.unknown()).default({}),
  visibility: visibility.default('private'),
});

export const savedViewChangeSchema = z
  .strictObject({ name: savedViewName, params: z.record(z.string(), z.unknown()), visibility })
  .partial()
  .refine((change) => Object.keys(change).length > 0, 'Tidak ada yang diubah');

export const savedViewListQuerySchema = z.object({
  page: z.enum(SAVED_VIEW_PAGES, { error: 'Halaman tampilan tidak dikenal' }).optional(),
});
