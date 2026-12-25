import { z } from 'zod';

import { PERIOD_PATTERN } from '../utils/period';

/** What a key may read besides regions, periods and revenue types, which every key may. */
export const API_PERMISSIONS = ['revenue:read', 'targets:read'] as const;
export type ApiPermission = (typeof API_PERMISSIONS)[number];

export interface ApiKey {
  id: string;
  name: string;
  /** Last characters of the key. */
  hint: string;
  permissions: ApiPermission[];
  /** Empty: all regions. */
  regions: Array<{ regionId: string; name: string; level: number }>;
  requestsPerMinute: number;
  createdBy: string | null;
  /** Whoever made it knows the key, and can no longer sign in. */
  creatorDisabled: boolean;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

/**
 * The answers of the integration API, version 1. The OpenAPI document is made
 * from these, and the tests compare real answers with them. Adding a field is
 * fine; changing or removing one needs a version 2.
 */
const code = (text: string, example: string) => z.string().describe(text).meta({ example });
const amount = z.string().regex(/^-?\d+(\.\d+)?$/).describe('Rupiah, sebagai teks agar tidak ada pembulatan').meta({ example: '1250000000.00' });
const period = z.string().regex(PERIOD_PATTERN).describe('Bulan, YYYY-MM').meta({ example: '2026-09' });

export const integrationRegion = z.strictObject({
  code: code('Kode BPS', '7371'),
  kemendagriCode: z.string().nullable().describe('Kode Kemendagri, null bila tidak diketahui').meta({ example: '73.71' }),
  name: z.string().meta({ example: 'Kota Makassar' }),
  level: z.enum(['province', 'regency']).describe('province: provinsi. regency: kabupaten atau kota'),
  provinceCode: z.string().nullable().describe('Kode BPS provinsinya, null untuk provinsi').meta({ example: '73' }),
});
export const integrationRevenueType = z.strictObject({ code: code('Kode jenis penerimaan', 'pkb'), name: z.string().meta({ example: 'Pajak Kendaraan Bermotor (PKB)' }) });
export const integrationPeriod = z.strictObject({
  period,
  reportedRegions: z.int().describe('Kabupaten/kota yang angkanya sudah dipublikasikan untuk bulan ini'),
  publishedAt: z.iso.datetime().nullable().describe('Sejak kapan angka terbaru bulan ini dapat dibaca, null bila tidak tercatat'),
});
const amounts = {
  gross: amount.nullable().describe('Setoran bruto. null: belum dilaporkan. "0.00": dilaporkan nihil'),
  provinceShare: amount.nullable().describe('Bagian provinsi menurut aturan yang berlaku pada bulan itu'),
  net: amount.nullable().describe('Bruto dikurangi bagian provinsi'),
};
const place = { code: integrationRegion.shape.code, name: integrationRegion.shape.name, provinceCode: integrationRegion.shape.provinceCode };
const demo = z.literal(true).optional().describe('Hanya ada bila angka di server ini dibuat-buat untuk mencoba Petakeu. Jangan disalin sebagai penerimaan');
export const integrationRevenue = z.strictObject({
  period,
  demo,
  regions: z.array(
    z.strictObject({
      ...place,
      reported: z.boolean().describe('false: belum ada laporan yang dipublikasikan'),
      ...amounts,
      byType: z.array(z.strictObject({ type: code('Kode jenis penerimaan', 'pkb'), ...amounts })),
    }),
  ),
});
export const integrationTargets = z.strictObject({
  period,
  demo,
  regions: z.array(z.strictObject({ ...place, target: amount.nullable().describe('null: tidak ada target'), byType: z.array(z.strictObject({ type: code('Kode jenis penerimaan', 'pkb'), target: amount })) })),
});

export type IntegrationRegion = z.infer<typeof integrationRegion>;
export type IntegrationRevenueType = z.infer<typeof integrationRevenueType>;
export type IntegrationPeriod = z.infer<typeof integrationPeriod>;
export type IntegrationRevenue = z.infer<typeof integrationRevenue>;
export type IntegrationTargets = z.infer<typeof integrationTargets>;

export const figuresQuery = z.strictObject({
  period: z.string({ error: 'Parameter period wajib diisi dengan format YYYY-MM' }).regex(PERIOD_PATTERN, 'Parameter period harus berformat YYYY-MM').describe('Bulan, YYYY-MM'),
  province: z.string().regex(/^\d{2}$/, 'Parameter province harus berupa kode BPS provinsi dua angka').optional().describe('Hanya kabupaten/kota di provinsi ini: kode BPS dua angka'),
  type: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'Parameter type harus berupa satu kode jenis penerimaan').optional().describe('Hanya jenis penerimaan ini'),
});
export type FiguresQuery = z.infer<typeof figuresQuery>;
