import { useMe } from "../../hooks/useMe";

const SHOWN = 3;

/** For people limited to some regions: totals and ranks on this page are about those only. */
export function ScopeNotice() {
  const scope = useMe().data?.scope;
  if (!scope || scope.unrestricted) return null;
  const names = scope.regions.map((region) => region.name);
  const rest = names.length - SHOWN;
  return (
    <p data-testid="scope-notice" className="ls-well px-5 py-3 text-sm">
      Angka, jumlah, dan peringkat di halaman ini hanya mencakup wilayah kerja Anda:{" "}
      <strong title={rest > 0 ? names.join(", ") : undefined}>
        {names.slice(0, SHOWN).join(", ")}
        {rest > 0 && `, dan ${rest} lainnya`}
      </strong>
      .
    </p>
  );
}
