import type { AccountRole } from '../types/auth';

export type NotificationChannel = 'inApp' | 'email';

interface NotificationKindDefinition {
  label: string;
  description: string;
  /** Who can receive it at all. */
  roles: readonly AccountRole[];
  /** Channels that exist for it, with what applies until someone chooses. */
  defaults: Partial<Record<NotificationChannel, boolean>>;
}

/**
 * Everything people can be told about and switch off. Mails about their own
 * account (invitations, resets, a new sign-in) are not here: those always arrive.
 */
export const NOTIFICATION_KINDS = {
  approval: {
    label: 'Persetujuan unggahan',
    description: 'Unggahan menunggu tinjauan, atau unggahan Anda diberi catatan, disetujui, atau dipublikasikan.',
    roles: ['operator', 'admin'],
    defaults: { inApp: true, email: true },
  },
  alert_assigned: {
    label: 'Peringatan ditugaskan kepada Anda',
    description: 'Seseorang meminta Anda menindaklanjuti peringatan fiskal.',
    roles: ['operator', 'admin'],
    defaults: { inApp: true, email: true },
  },
  alert_digest: {
    label: 'Ringkasan peringatan harian',
    description: 'Setiap pagi, bila ada peringatan fiskal baru untuk wilayah Anda.',
    roles: ['viewer', 'operator', 'admin'],
    defaults: { email: false },
  },
  report: {
    label: 'Laporan selesai',
    description: 'Laporan yang Anda minta sudah siap atau gagal dibuat.',
    roles: ['viewer', 'operator', 'admin'],
    defaults: { inApp: true, email: false },
  },
  schedule: {
    label: 'Jadwal laporan bermasalah',
    description: 'Laporan terjadwal Anda gagal dibuat atau tidak sampai ke penerimanya.',
    roles: ['operator', 'admin'],
    defaults: { inApp: true, email: true },
  },
  failure: {
    label: 'Gangguan sistem',
    description: 'Unggahan, laporan, atau surel gagal karena gangguan dan perlu dicoba lagi. Paling banyak satu kabar per hari.',
    roles: ['admin'],
    defaults: { inApp: true, email: false },
  },
  admin_account: {
    label: 'Perubahan akun admin',
    description: 'Seseorang menjadi admin, atau alamat email, kata sandi, atau autentikasi dua langkah seorang admin diubah oleh admin lain.',
    roles: ['admin'],
    defaults: { inApp: true, email: true },
  },
  backup: {
    label: 'Pencadangan berhenti',
    description: 'Setiap hari selama tidak ada cadangan data yang berhasil dalam 26 jam terakhir.',
    roles: ['admin'],
    defaults: { inApp: true, email: true },
  },
  integration: {
    label: 'Kunci API akan berakhir',
    description: 'Dua minggu sebelum kunci API yang dipakai sistem lain berakhir.',
    roles: ['admin'],
    defaults: { inApp: true, email: true },
  },
} as const satisfies Record<string, NotificationKindDefinition>;

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;

export const isNotificationKind = (value: string): value is NotificationKind => Object.keys(NOTIFICATION_KINDS).includes(value);
export const definitionOf = (kind: NotificationKind): NotificationKindDefinition => NOTIFICATION_KINDS[kind];
