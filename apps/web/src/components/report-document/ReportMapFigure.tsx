import { formatCurrencyCompact } from "../../lib/format";
import { ZERO_CLASS, classColor } from "../../lib/map-palette";

import type { PrintableReport } from "../../types/printable-report";

/** Hatched, so that nobody reads it as a low amount. */
const UNREPORTED_FILL = "url(#unreported)";

/** The regions in the colours of the map in the app, as vectors, so that they stay sharp in print. */
export function ReportMapFigure({ map, basis }: { map: NonNullable<PrintableReport["map"]>; basis: string }) {
  const [x, y, width, height] = map.viewBox;
  const hatch = width / 170;
  const unreported = map.regions.filter((region) => region.classIndex === null).length;
  const zeros = map.regions.filter((region) => region.classIndex === ZERO_CLASS).length;
  const coloured = map.regions.length - unreported - zeros;
  return (
    <figure className="break-inside-avoid">
      <svg
        viewBox={`${x} ${y} ${width} ${height}`}
        className="mx-auto max-h-[120mm] w-full"
        role="img"
        aria-label={`Peta ${map.regions.length} kabupaten/kota menurut ${basis.toLowerCase()}. ${unreported} belum lapor. Angkanya ada di tabel.`}
      >
        <defs>
          <pattern id="unreported" width={hatch} height={hatch} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={hatch} height={hatch} fill="#f1f5f9" />
            <rect width={hatch / 4} height={hatch} fill="#94a3b8" />
          </pattern>
        </defs>
        {map.regions.map((region) => (
          <path key={region.id} d={region.path} fill={region.classIndex === null ? UNREPORTED_FILL : classColor(region.classIndex)} stroke={region.classIndex === ZERO_CLASS ? "#94a3b8" : "#ffffff"} strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
        ))}
        {map.provinces.map((path, index) => (
          <path key={index} d={path} fill="none" stroke="#475569" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <figcaption className="mt-2 text-[8pt] text-slate-700">
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {zeros > 0 && (
            <li className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border border-slate-400 bg-white" />
              Rp 0 ({zeros})
            </li>
          )}
          {/* Fewer regions than classes give the same class twice. */}
          {map.classes.map((range, index) => coloured > 0 && (index === 0 || range.max > map.classes[index - 1].max) && (
            <li key={index} className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border border-slate-300" style={{ backgroundColor: classColor(index) }} />
              {range.min === range.max ? formatCurrencyCompact(range.max) : `${formatCurrencyCompact(range.min)} – ${formatCurrencyCompact(range.max)}`}
            </li>
          ))}
          {unreported > 0 && (
            <li className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border border-slate-300 bg-[repeating-linear-gradient(135deg,#94a3b8_0_1px,#f1f5f9_1px_4px)]" />
              Belum lapor ({unreported})
            </li>
          )}
        </ul>
        <p className="mt-1 text-slate-500">{basis}, dibagi dalam kelompok dengan jumlah wilayah yang sama. Batas wilayah: BPS (2020) via OCHA/HDX, CC BY 3.0 IGO.</p>
      </figcaption>
    </figure>
  );
}
