import { recipientDomains } from '../config/recipient-domains';
import { AppError } from '../utils/app-error';

export function isAllowedRecipient(email: string, ownerEmail: string, domains: readonly string[] = recipientDomains()): boolean {
  const address = email.toLowerCase();
  if (address === ownerEmail.toLowerCase()) return true;
  const domain = address.slice(address.lastIndexOf('@') + 1);
  return domains.some((allowed) => (allowed.startsWith('*.') ? domain.endsWith(allowed.slice(1)) : domain === allowed));
}

export function assertAllowedRecipients(recipients: readonly string[], ownerEmail: string): void {
  const domains = recipientDomains();
  const refused = recipients.filter((recipient) => !isAllowedRecipient(recipient, ownerEmail, domains));
  if (refused.length === 0) return;
  throw new AppError(
    domains.length === 0
      ? 'Laporan terjadwal hanya dapat dikirim ke alamat surel pemilik jadwalnya. Minta pengelola server mengatur domain penerima bila perlu alamat lain.'
      : `Alamat ${refused.join(', ')} tidak termasuk domain yang diizinkan (${domains.join(', ')})`,
    400,
    { code: 'RECIPIENT_DOMAIN', recipients: refused },
  );
}
