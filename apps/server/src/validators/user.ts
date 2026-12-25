import { z } from 'zod';

import { personName } from './auth';

const email = z.string().trim().max(254).email('Alamat email tidak valid');
const role = z.enum(['viewer', 'operator', 'admin'], { message: 'Peran tidak valid' });
/** More than there are regions, so that a selection is never refused for its size. */
const regionIds = z.array(z.string().uuid('ID wilayah tidak valid')).max(2000);

export const inviteUserSchema = z
  .object({ email, name: personName, role, regionIds: regionIds.default([]) })
  .strict();

export const updateUserSchema = z
  .object({ email: email.optional(), name: personName.optional(), role: role.optional(), disabled: z.boolean().optional() })
  .strict()
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), 'Tidak ada perubahan');

export const userRegionsSchema = z.object({ regionIds }).strict();
