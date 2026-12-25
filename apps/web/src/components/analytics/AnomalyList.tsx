import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { describeAnomaly } from "../../lib/comparison";
import { Button } from "../ui/button";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatPeriod } from "./analytics-utils";

import type { AnalyticsAnomaly } from "../../types/analytics";

const FIRST = 5;

/** Amounts far from what the region usually reports, in words. A reason to look, not a verdict. */
export function AnomalyList({ data, period }: { data: AnalyticsAnomaly[]; period: string }) {
  const [showAll, setShowAll] = useState(false);
  return (
    <AnalyticsSection
      title="Nilai tidak biasa" term="anomali"
      description={`Setoran ${formatPeriod(period)} yang jauh dari kebiasaan wilayah itu dalam 12 bulan sebelumnya. Periksa apakah angkanya benar; penyebabnya bisa saja wajar.`}
      eyebrow="Perlu dicek"
    >
      {data.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">Tidak ada nilai yang menyimpang jauh. Wilayah dengan riwayat kurang dari enam bulan tidak dinilai.</p>
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {(showAll ? data : data.slice(0, FIRST)).map((anomaly) => (
              <li key={anomaly.regionId} className="flex gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-5 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <Link to={`/map?${new URLSearchParams({ period, region: anomaly.regionName })}`} className="font-bold underline underline-offset-2">{anomaly.regionName}</Link>
                  {anomaly.provinceName && <span> · {anomaly.provinceName}</span>}
                  <p>{describeAnomaly(anomaly)}</p>
                </div>
              </li>
            ))}
          </ul>
          {data.length > FIRST && (
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Tampilkan lebih sedikit" : `Tampilkan semua (${data.length})`}
            </Button>
          )}
        </>
      )}
    </AnalyticsSection>
  );
}
