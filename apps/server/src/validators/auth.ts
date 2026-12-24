import { z } from 'zod';

import { PASSWORD_MAX_LENGTH } from '../utils/password';

const email = z.string().trim().min(3).max(254).email('Alamat email tidak valid');
/** Only bounded here; new passwords are judged by `assertStrongPassword`. */
const password = z.string().min(1, 'Kata sandi wajib diisi').max(PASSWORD_MAX_LENGTH * 4);
const token = z.string().regex(/^[\w-]{20,200}$/, 'Tautan tidak valid');
export const personName = z
  .string()
  .trim()
  .min(2, 'Nama minimal 2 karakter')
  .max(120, 'Nama maksimal 120 karakter')
  .regex(/^\P{C}*$/u, 'Nama berisi karakter yang tidak dapat dipakai')
  // The audit trail uses this name for what the server does by itself.
  .refine((name) => name.toLowerCase() !== 'sistem', 'Nama ini tidak dapat dipakai');

export const loginSchema = z.object({ email, password }).strict();
export const forgotPasswordSchema = z.object({ email }).strict();
export const resetPasswordSchema = z.object({ token, password }).strict();
export const changePasswordSchema = z.object({ currentPassword: password, newPassword: password }).strict();
export const inviteTokenSchema = z.object({ token }).strict();
export const acceptInviteSchema = z.object({ token, name: personName, password }).strict();
export const updateMeSchema = z.object({ name: personName }).strict();
