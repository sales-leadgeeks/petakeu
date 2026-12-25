import { useState } from "react";

import { useNotificationPreferences, useSaveNotificationPreference } from "../../hooks/useNotifications";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { Notice } from "../ui/form";

import type { NotificationPreference } from "../../types/notification";

const CHANNELS = [["inApp", "Di aplikasi"], ["email", "Surel"]] as const;
type Channel = (typeof CHANNELS)[number][0];

export function NotificationPreferencesCard({ className, headingClass }: { className: string; headingClass: string }) {
  const preferences = useNotificationPreferences();
  const save = useSaveNotificationPreference();
  // The box stays as it was clicked while the server is asked, and goes back if it refuses.
  const [clicked, setClicked] = useState<{ kind: string; channel: Channel; on: boolean } | null>(null);
  const change = (preference: NotificationPreference, channel: Channel, on: boolean) => {
    // One at a time, without taking the focus away from the box.
    if (save.isPending) return;
    setClicked({ kind: preference.kind, channel, on });
    save.mutate({ kind: preference.kind, inApp: preference.inApp ?? false, email: preference.email ?? false, [channel]: on }, { onSettled: () => setClicked(null) });
  };
  const isOn = (preference: NotificationPreference, channel: Channel) =>
    clicked?.kind === preference.kind && clicked.channel === channel ? clicked.on : preference[channel] ?? false;

  return (
    <section className={className} aria-labelledby="profile-notifications">
      <div>
        <h2 id="profile-notifications" className={headingClass}>Pemberitahuan</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Pilih kabar yang ingin Anda terima. Surel tentang keamanan akun, seperti atur ulang kata sandi, selalu dikirim.</p>
      </div>
      <QueryState {...queryStateProps(preferences, preferences.data?.length === 0)} emptyTitle="Tidak ada pemberitahuan untuk peran Anda." compact>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {(preferences.data ?? []).map((preference) => (
            <li key={preference.kind} className="py-3">
              <fieldset className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" aria-busy={save.isPending}>
                <legend className="sr-only">{preference.label}</legend>
                <div className="min-w-0" aria-hidden="true">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{preference.label}</p>
                  <p className="text-xs leading-5 text-slate-600 dark:text-slate-400">{preference.description}</p>
                </div>
                <div className="flex shrink-0 gap-4">
                  {CHANNELS.map(([channel, label]) => preference[channel] !== null && (
                    <label key={channel} className="flex min-h-11 items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                      <input type="checkbox" checked={isOn(preference, channel)} onChange={(event) => change(preference, channel, event.target.checked)} className="h-4 w-4 accent-emerald-700" />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          ))}
        </ul>
      </QueryState>
      {save.isError && <Notice tone="error">{save.error.message}</Notice>}
    </section>
  );
}
