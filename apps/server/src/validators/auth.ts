import { z } from 'zod';

import { PASSWORD_MAX_LENGTH } from '../utils/password';

const email = z.string().trim().min(3).max(254).email('Alamat email tidak valid');
/** Only bounded here; new passwords are judged by `assertStrongPassword`. */
const password = z.string().min(1, 'Kata sandi wajib diisi').max(PASSWORD_MAX_LENGTH * 4);
/** Whatever a mail program has made of the link: one that does not exist gets the answer that says what to do. */
const token = z.string().max(400);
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

const code = z.string().trim().min(6, 'Masukkan kode').max(40);
export const secondFactorSchema = z.object({ challenge: z.string().min(20).max(2000), code }).strict();
export const setupCodeSchema = z.object({ token: z.string().min(20).max(2000), code }).strict();
/** The query string the identity provider added to the return address. */
export const ssoAnswerSchema = z.object({ query: z.string().min(1).max(8000) }).strict();
export const passwordSchema = z.object({ password }).strict();
export const codeSchema = z.object({ code }).strict();
