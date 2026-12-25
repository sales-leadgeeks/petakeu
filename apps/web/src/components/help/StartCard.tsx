import { X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useAuth, type UserRole } from "../../lib/auth";

interface Step {
  title: string;
  about: string;
  to: string;
}

/** What someone does first, by role. */
const STEPS: Record<Exclude<UserRole, "public">, Step[]> = {
  viewer: [
    { title: "Pilih satu provinsi", about: "Peta lalu menampilkan kabupaten/kotanya.", to: "/map?level=1" },
    { title: "Lihat capaian tahun ini", about: "Target, tren, dan laporan yang belum masuk.", to: "/analytics" },
    { title: "Buat laporan pertama", about: "PDF dengan peta, atau Excel.", to: "/reports" }
  ],
  operator: [
    { title: "Unggah rekap setoran", about: "Templat tersedia, tetapi rekap Anda sendiri juga dikenali.", to: "/uploads" },
    { title: "Periksa peringatan", about: "Wilayah yang setorannya nol atau turun jauh.", to: "/alerts" },
    { title: "Jadwalkan laporan bulanan", about: "Dikirim lewat surel tanpa perlu diminta.", to: "/reports?tab=jadwal" }
  ],
  admin: [
    { title: "Amankan akun Anda", about: "Aktifkan autentikasi dua langkah.", to: "/profile" },
    { title: "Undang rekan", about: "Tentukan peran dan wilayah kerjanya.", to: "/admin/users" },
    { title: "Periksa aturan bagi hasil", about: "Tarif bawaannya 15% untuk seluruh Indonesia.", to: "/admin/fiscal-rules" }
  ]
};

const keyOf = (userId: string) => `petakeu-start-card:${userId}`;
function wasClosed(userId: string): boolean {
  try {
    return window.localStorage.getItem(keyOf(userId)) === "closed";
  } catch {
    return true;
  }
}

/** For the first visit; closed for good on this device with one click. */
export function StartCard() {
  const { user, role } = useAuth();
  const [closed, setClosed] = useState<string | null>(null);
  if (!user || !role || role === "public" || closed === user.id || wasClosed(user.id)) return null;
  const close = () => {
    try {
      window.localStorage.setItem(keyOf(user.id), "closed");
    } catch {
      // Private mode: closed until the next visit.
    }
    setClosed(user.id);
  };
  return (
    <section aria-labelledby="start-card-title" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:p-5 dark:border-emerald-800 dark:bg-emerald-950/40">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="start-card-title" className="text-base font-bold text-emerald-950 dark:text-emerald-50">Mulai di sini</h2>
          <p className="text-sm text-emerald-900 dark:text-emerald-100">
            Tiga langkah pertama. Selengkapnya di <Link to={`/bantuan${role === "viewer" ? "" : `?panduan=${role}`}`} className="font-semibold underline underline-offset-2">Bantuan</Link>.
          </p>
        </div>
        <button type="button" onClick={close} aria-label="Tutup langkah pertama" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-emerald-900 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-emerald-100 dark:hover:bg-emerald-900/50">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <ol className="mt-3 grid gap-2 md:grid-cols-3">
        {STEPS[role].map(({ title, about, to }, index) => (
          <li key={title}>
            <Link to={to} className="flex h-full gap-3 rounded-xl border border-emerald-200 bg-white p-3 text-sm hover:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-800 dark:bg-slate-900">
              <span className="font-bold text-emerald-800 dark:text-emerald-300" aria-hidden="true">{index + 1}</span>
              <span>
                <span className="block font-bold text-slate-900 dark:text-slate-100">{title}</span>
                <span className="block text-slate-700 dark:text-slate-200">{about}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
