import { useMe } from "../../hooks/useMe";

const SHOWN = 3;

/** For people limited to some regions: totals and ranks on this page are about those only. */
export function ScopeNotice() {
  const scope = useMe().data?.scope;
  if (!scope || scope.unrestricted) return null;
  const names = scope.regions.map((region) => region.name);
  const rest = names.length - SHOWN;
  return (
    <p data-testid="scope-notice" className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
      Angka, jumlah, dan peringkat di halaman ini hanya mencakup wilayah kerja Anda:{" "}
      <strong title={rest > 0 ? names.join(", ") : undefined}>
        {names.slice(0, SHOWN).join(", ")}
        {rest > 0 && `, dan ${rest} lainnya`}
      </strong>
      .
    </p>
  );
}
