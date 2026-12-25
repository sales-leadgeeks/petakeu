import { z } from 'zod';

import { PERIOD_PATTERN } from '../utils/period';

const period = z.string().regex(PERIOD_PATTERN, 'Periode harus berformat YYYY-MM');
const reason = z.string().trim().min(5, 'Alasan minimal 5 karakter').max(500, 'Alasan maksimal 500 karakter');

export const fiscalRuleSchema = z
  .object({
    revenueType: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).nullable().default(null),
    regionId: z.string().uuid('Wilayah tidak valid').nullable().default(null),
    rate: z.number().min(0, 'Tarif minimal 0%').max(1, 'Tarif maksimal 100%')
      .refine((rate) => Math.abs(rate * 100_000 - Math.round(rate * 100_000)) < 1e-6, 'Tarif maksimal tiga angka di belakang koma'),
    effectiveFrom: period,
    effectiveTo: period.nullable().default(null),
    reason,
  })
  .strict()
  .refine((rule) => rule.effectiveTo === null || rule.effectiveTo >= rule.effectiveFrom, {
    path: ['effectiveTo'],
    message: 'Periode akhir harus sesudah atau sama dengan periode awal',
  });

export const endFiscalRuleSchema = z.object({ effectiveTo: period, reason }).strict();
