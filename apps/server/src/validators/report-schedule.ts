import { z } from 'zod';

import { TIMEZONES } from '../services/report-schedule-time';

const zones = Object.keys(TIMEZONES) as [keyof typeof TIMEZONES, ...Array<keyof typeof TIMEZONES>];
const ids = z.array(z.string().uuid('Wilayah tidak valid')).max(600).default([]);

export const reportScheduleSchema = z.object({
  name: z.string().trim().min(1, 'Nama jadwal wajib diisi').max(120, 'Nama jadwal paling panjang 120 karakter'),
  cadence: z.enum(['weekly', 'monthly'], { message: 'Pilih mingguan atau bulanan' }),
  day: z.number({ message: 'Pilih hari' }).int(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Jam harus ditulis seperti 07:30'),
  timezone: z.enum(zones, { message: 'Pilih WIB, WITA, atau WIT' }),
  recipients: z.array(z.string().trim().toLowerCase().email('Alamat surel penerima tidak valid').max(254)).min(1, 'Isi paling sedikit satu penerima').max(20, 'Paling banyak 20 penerima')
    .transform((addresses) => [...new Set(addresses)]),
  format: z.enum(['pdf', 'excel'], { message: 'Pilih PDF atau Excel' }),
  regionIds: ids,
  provinceIds: ids,
  revenueTypes: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/)).max(20).default([]),
  rankingCriterion: z.enum(['total', 'average_monthly', 'target_achievement', 'growth', 'surplus', 'deficit']).default('total'),
  amountBasis: z.enum(['gross', 'share', 'net']).default('gross'),
  reportType: z.enum(['full', 'executive-summary', 'rankings', 'monthly-breakdown', 'target-achievement', 'missing-data']).default('full'),
  templateId: z.string().uuid().nullable().default(null),
  enabled: z.boolean().default(true),
}).strict().superRefine(({ cadence, day }, context) => {
  const last = cadence === 'weekly' ? 7 : 31;
  if (day < 1 || day > last) {
    context.addIssue({ code: 'custom', path: ['day'], message: cadence === 'weekly' ? 'Pilih hari Senin sampai Minggu' : 'Tanggal harus antara 1 dan 31' });
  }
});

export type ReportScheduleInput = z.infer<typeof reportScheduleSchema>;
