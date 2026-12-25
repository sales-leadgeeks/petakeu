import { z } from 'zod';

import { API_PERMISSIONS } from '../types/integration';

const name = z.string({ error: 'Nama wajib diisi' }).trim().min(2, 'Nama minimal 2 karakter').max(80, 'Nama maksimal 80 karakter');

export const createApiKeySchema = z.strictObject({
  name,
  permissions: z.array(z.enum(API_PERMISSIONS, { message: 'Izin tidak dikenali' })).max(API_PERMISSIONS.length),
  regionIds: z.array(z.string().uuid('ID wilayah tidak valid')).max(2000),
  expiresInDays: z.int('Masa berlaku harus berupa jumlah hari').min(1, 'Masa berlaku minimal 1 hari').max(366, 'Masa berlaku paling lama satu tahun'),
  requestsPerMinute: z.int('Batas permintaan harus berupa bilangan bulat').min(10, 'Batas permintaan minimal 10 per menit').max(600, 'Batas permintaan paling banyak 600 per menit').default(120),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

export const createWebhookSchema = z.strictObject({ name, url: z.string({ error: 'Alamat wajib diisi' }).trim().max(2000, 'Alamat terlalu panjang') });
