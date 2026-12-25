import { SegmentedToggle, type SegmentedOption } from "./SegmentedToggle";

export type MapView = "peta" | "tabel";

const OPTIONS: readonly SegmentedOption<MapView>[] = [
  { value: "peta", label: "Peta" },
  { value: "tabel", label: "Tabel" }
];

interface MapViewToggleProps {
  value: MapView;
  onChange: (view: MapView) => void;
  className?: string;
}

/** Peta | Tabel switch for the map card (`?view=` in the URL). */
export function MapViewToggle({ value, onChange, className }: MapViewToggleProps) {
  return <SegmentedToggle label="Tampilan peta" options={OPTIONS} value={value} onChange={onChange} className={className} />;
}
