import { KeyRound, Webhook as WebhookIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { apiClient } from "../../api/client";
import { RegionAccessField, type RegionAccess } from "../../components/admin/RegionAccessField";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { CopyPanel } from "../../components/ui/CopyPanel";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { SidePanel } from "../../components/ui/SidePanel";
import { Notice, TextField, inputClass, primaryButtonClass, secondaryButtonClass } from "../../components/ui/form";
import { buildUrl } from "../../config/api";
import { useApiKeys, useIntegrationMutation, useWebhooks } from "../../hooks/useIntegrations";
import { useToast } from "../../hooks/useToast";
import { formatDate, formatDateTime, formatNumber } from "../../lib/format";
import { cn } from "../../lib/utils";

import type { ApiKey, ApiPermission, Webhook, WebhookDelivery } from "../../types/integration";

const PERMISSIONS: ReadonlyArray<{ value: ApiPermission; label: string; description: string }> = [
  { value: "revenue:read", label: "Penerimaan", description: "Setoran bruto, bagian provinsi, dan setoran bersih" },
  { value: "targets:read", label: "Target", description: "Target pendapatan per bulan" }
];
const LIFETIMES = [[30, "30 hari"], [90, "90 hari"], [180, "180 hari"], [365, "Satu tahun"]] as const;
const LIMITS = [60, 120, 300, 600] as const;
const DAY_MS = 86_400_000;

const KEY_STATUS = { active: "Aktif", expired: "Berakhir", revoked: "Dicabut" } as const;
const DELIVERY_STATUS: Record<WebhookDelivery["status"], string> = { waiting: "Menunggu", sending: "Dikirim", delivered: "Diterima", failed: "Gagal", dismissed: "Diabaikan" };
const EVENT_LABELS: Record<WebhookDelivery["type"], string> = { "period.published": "Angka dipublikasikan", ping: "Uji coba" };

const cardClass = "rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900";
const smallButtonClass = `${secondaryButtonClass} h-9 px-3 text-xs`;
const mutedClass = "text-xs text-slate-600 dark:text-slate-400";

/** Something shown once: a key, or the secret of a webhook. */
interface Secret {
  title: string;
  label: string;
  note: string;
  value: string;
}

export function IntegrationsPage() {
  const [creating, setCreating] = useState<"key" | "webhook" | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const done = (next: Secret) => {
    setCreating(null);
    setSecret(next);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      <header>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Integrasi</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
          Sistem lain dapat membaca angka yang sudah dipublikasikan. Angka yang masih menunggu persetujuan tidak pernah dikirim.{" "}
          <a href={buildUrl("/integration/v1/openapi.json")} target="_blank" rel="noreferrer" className="font-semibold text-emerald-800 underline underline-offset-2 dark:text-emerald-300">Dokumen OpenAPI untuk pengembang</a>
        </p>
      </header>
      <ApiKeys onCreate={() => setCreating("key")} />
      <Webhooks onCreate={() => setCreating("webhook")} />
      {creating === "key" && <KeyPanel onClose={() => setCreating(null)} onCreated={done} />}
      {creating === "webhook" && <WebhookPanel onClose={() => setCreating(null)} onCreated={done} />}
      {secret && <CopyPanel {...secret} onClose={() => setSecret(null)} />}
    </div>
  );
}

function SectionHeader({ id, icon: Icon, title, description, action, onAction }: { id: string; icon: typeof KeyRound; title: string; description: string; action: string; onAction: () => void }) {
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-72">
        <h2 id={id} className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100"><Icon className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />{title}</h2>
        <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">{description}</p>
      </div>
      <button type="button" onClick={onAction} className={primaryButtonClass}>{action}</button>
    </div>
  );
}

const permissionNames = (key: ApiKey) => PERMISSIONS.filter(({ value }) => key.permissions.includes(value)).map(({ label }) => label).join(" dan ") || "Hanya daftar wilayah dan bulan";
function regionNames({ regions }: ApiKey): string {
  if (regions.length === 0) return "Semua wilayah";
  const names = regions.slice(0, 2).map((region) => region.name).join(", ");
  return regions.length > 2 ? `${names}, +${regions.length - 2} lagi` : names;
}

function ApiKeys({ onCreate }: { onCreate: () => void }) {
  const keys = useApiKeys();
  const { addToast } = useToast();
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const revoke = useIntegrationMutation(apiClient.revokeApiKey);

  return (
    <section className={cardClass} aria-labelledby="api-keys">
      <SectionHeader id="api-keys" icon={KeyRound} title="Kunci API" description="Buat satu kunci untuk setiap sistem, agar dapat dicabut tanpa mengganggu yang lain." action="Buat kunci" onAction={onCreate} />
      <QueryState {...queryStateProps(keys, keys.data?.length === 0)} loadingLabel="Memuat kunci…" errorTitle="Gagal memuat kunci." emptyTitle="Belum ada kunci API.">
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {keys.data?.map((key) => {
            const active = key.status === "active";
            const soon = active && Date.parse(key.expiresAt) - Date.now() < 14 * DAY_MS;
            return (
              <li key={key.id} data-testid="api-key-row" className="flex flex-wrap items-start justify-between gap-3 py-3.5">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm">
                    <span className={cn("font-semibold", active ? "text-slate-900 dark:text-slate-100" : "text-slate-600 dark:text-slate-400")}>{key.name}</span>{" "}
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-400">petakeu_…{key.hint}</span>
                    {!active && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">{KEY_STATUS[key.status]}</span>}
                  </p>
                  <p className={mutedClass}>{permissionNames(key)} · {regionNames(key)} · {formatNumber(key.requestsPerMinute)} permintaan per menit</p>
                  <p className={mutedClass}>
                    {key.status !== "revoked" && <span className={cn(soon && "font-semibold text-amber-800 dark:text-amber-300")}>{active ? "Berlaku sampai" : "Berakhir pada"} {formatDate(key.expiresAt)} · </span>}
                    {key.lastUsedAt ? `terakhir dipakai ${formatDateTime(key.lastUsedAt)}` : "belum pernah dipakai"}
                    {key.createdBy && ` · dibuat oleh ${key.createdBy}`}
                  </p>
                  {active && key.creatorDisabled && <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">Pembuatnya sudah nonaktif dan mungkin masih menyimpan kunci ini. Ganti dengan kunci baru.</p>}
                </div>
                {active && <button type="button" onClick={() => setRevoking(key)} aria-label={`Cabut kunci ${key.name}`} className={smallButtonClass}>Cabut</button>}
              </li>
            );
          })}
        </ul>
      </QueryState>
      <ConfirmDialog
        open={revoking !== null}
        title={`Cabut kunci ${revoking?.name}?`}
        description="Sistem yang memakainya langsung kehilangan akses. Kunci yang dicabut tidak dapat dihidupkan lagi."
        confirmLabel="Cabut kunci"
        pending={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking.id, {
          onSuccess: () => addToast("success", `Kunci ${revoking.name} dicabut`),
          onError: (error) => addToast("error", error.message),
          onSettled: () => setRevoking(null)
        })}
        onCancel={() => setRevoking(null)}
      />
    </section>
  );
}

function KeyPanel({ onClose, onCreated }: { onClose: () => void; onCreated: (secret: Secret) => void }) {
  const [name, setName] = useState("");
  const [permissions, setPermissions] = useState<ApiPermission[]>(["revenue:read"]);
  const [access, setAccess] = useState<RegionAccess>(null);
  const [days, setDays] = useState<number>(180);
  const [limit, setLimit] = useState<number>(120);
  const create = useIntegrationMutation(apiClient.createApiKey);
  const incomplete = permissions.length === 0 || (access !== null && access.length === 0);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (incomplete) return;
    create.mutate(
      { name: name.trim(), permissions, regionIds: (access ?? []).map((region) => region.regionId), expiresInDays: days, requestsPerMinute: limit },
      {
        onSuccess: ({ apiKey, key }) => onCreated({
          title: `Kunci ${apiKey.name} siap`, label: "Kunci API", value: key,
          note: "Pasang di sistem yang akan memakainya, atau sampaikan lewat saluran yang aman. Kunci ini tidak akan ditampilkan lagi. Bila hilang, buat yang baru."
        })
      }
    );
  };

  return (
    <SidePanel title="Buat kunci API" onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <TextField label="Nama sistem" required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} hint="Misalnya: Dasbor Bappeda" />
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">Yang boleh dibaca</legend>
          {PERMISSIONS.map(({ value, label, description }) => (
            <label key={value} className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" className="mt-1" checked={permissions.includes(value)} onChange={(event) => setPermissions((current) => (event.target.checked ? [...current, value] : current.filter((item) => item !== value)))} />
              <span><span className="block font-semibold text-slate-900 dark:text-slate-100">{label}</span><span className={mutedClass}>{description}</span></span>
            </label>
          ))}
          {permissions.length === 0 && <p className="text-xs text-amber-800 dark:text-amber-300">Pilih minimal satu.</p>}
        </fieldset>
        <RegionAccessField legend="Wilayah" value={access} onChange={setAccess} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
            <span className="block">Masa berlaku</span>
            <select value={days} onChange={(event) => setDays(Number(event.target.value))} className={cn(inputClass, "font-normal")}>
              {LIFETIMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
            <span className="block">Permintaan per menit</span>
            <select value={limit} onChange={(event) => setLimit(Number(event.target.value))} className={cn(inputClass, "font-normal")}>
              {LIMITS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        </div>
        {create.isError && <Notice tone="error">{create.error.message}</Notice>}
        <button type="submit" disabled={create.isPending || incomplete} className={`${primaryButtonClass} w-full`}>{create.isPending ? "Membuat…" : "Buat kunci"}</button>
      </form>
    </SidePanel>
  );
}

function Webhooks({ onCreate }: { onCreate: () => void }) {
  const webhooks = useWebhooks();
  const { addToast } = useToast();
  const [removing, setRemoving] = useState<Webhook | null>(null);
  const remove = useIntegrationMutation(apiClient.deleteWebhook);
  const ping = useIntegrationMutation(apiClient.pingWebhook);

  return (
    <section className={cardClass} aria-labelledby="webhooks">
      <SectionHeader id="webhooks" icon={WebhookIcon} title="Webhook" description="Alamat yang dipanggil begitu angka baru dipublikasikan, agar sistem lain tidak perlu terus bertanya. Isinya bulan dan wilayah, bukan angkanya." action="Tambah webhook" onAction={onCreate} />
      <QueryState {...queryStateProps(webhooks, webhooks.data?.length === 0)} loadingLabel="Memuat webhook…" errorTitle="Gagal memuat webhook." emptyTitle="Belum ada webhook.">
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {webhooks.data?.map((webhook) => (
            <li key={webhook.id} data-testid="webhook-row" className="space-y-2 py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{webhook.name}</p>
                  <p className={`${mutedClass} break-all`}>{webhook.url}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={ping.isPending} onClick={() => ping.mutate(webhook.id, { onError: (error) => addToast("error", error.message) })} aria-label={`Uji ${webhook.name}`} className={smallButtonClass}>Uji</button>
                  <button type="button" onClick={() => setRemoving(webhook)} aria-label={`Hapus ${webhook.name}`} className={smallButtonClass}>Hapus</button>
                </div>
              </div>
              {webhook.deliveries.length === 0 ? <p className={mutedClass}>Belum pernah dipanggil.</p> : (
                <ul aria-label={`Panggilan terakhir ke ${webhook.name}`} className="space-y-1">
                  {webhook.deliveries.map((delivery) => (
                    <li key={delivery.id} className="flex flex-wrap gap-x-2 text-xs text-slate-600 dark:text-slate-400">
                      <span className={cn("font-semibold", delivery.status === "delivered" && "text-emerald-800 dark:text-emerald-300", delivery.status === "failed" && "text-rose-700 dark:text-rose-300")}>{DELIVERY_STATUS[delivery.status]}</span>
                      <span>{EVENT_LABELS[delivery.type]}, {formatDateTime(delivery.createdAt)}</span>
                      {delivery.status !== "delivered" && delivery.result && <span>{delivery.result}{delivery.status === "waiting" && `, dicoba ${formatNumber(delivery.attempts)} kali`}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </QueryState>
      <ConfirmDialog
        open={removing !== null}
        title={`Hapus webhook ${removing?.name}?`}
        description="Alamat ini tidak dipanggil lagi, juga untuk panggilan yang masih menunggu."
        confirmLabel="Hapus"
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onError: (error) => addToast("error", error.message), onSettled: () => setRemoving(null) })}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}

function WebhookPanel({ onClose, onCreated }: { onClose: () => void; onCreated: (secret: Secret) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const create = useIntegrationMutation(apiClient.createWebhook);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ name: name.trim(), url: url.trim() }, {
      onSuccess: ({ webhook, secret }) => onCreated({
        title: `Webhook ${webhook.name} siap`, label: "Rahasia webhook", value: secret,
        note: "Pasang di sistem penerima. Dengan rahasia ini penerima memastikan bahwa panggilan benar berasal dari Petakeu. Rahasia tidak akan ditampilkan lagi."
      })
    });
  };

  return (
    <SidePanel title="Tambah webhook" onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <TextField label="Nama sistem" required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        <TextField label="Alamat" type="url" required maxLength={2000} placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} hint="Harus https:// dan dapat dijangkau dari internet." />
        {create.isError && <Notice tone="error">{create.error.message}</Notice>}
        <button type="submit" disabled={create.isPending} className={`${primaryButtonClass} w-full`}>{create.isPending ? "Menyimpan…" : "Tambah webhook"}</button>
      </form>
    </SidePanel>
  );
}
