/**
 * From the lowest class to the highest: one hue in equal steps of lightness, so
 * that the order also shows to colour-blind readers and in black and white. The
 * highest class stands out most from what lies behind it: dark on a light map,
 * light on a dark one.
 */
export const MAP_PALETTE = ["#b3e5ce", "#69c6a2", "#2f9f79", "#1a7457", "#094834"] as const;
export const MAP_PALETTE_DARK = ["#14523f", "#1a7457", "#2f9f79", "#69c6a2", "#c9f2df"] as const;

/** `classIndex` of a region that reported zero; it is in none of the groups. */
export const ZERO_CLASS = -1;

export function classColor(classIndex: number, dark = false): string {
  if (classIndex === ZERO_CLASS) return dark ? "#0f172a" : "#ffffff";
  const palette = dark ? MAP_PALETTE_DARK : MAP_PALETTE;
  return palette[classIndex] ?? palette[palette.length - 1];
}
