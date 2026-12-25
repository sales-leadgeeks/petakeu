/**
 * From the lowest class to the highest: one hue, light to dark, in equal steps
 * of lightness, so that the order also shows to colour-blind readers and in black and white.
 */
export const MAP_PALETTE = ["#b3e5ce", "#69c6a2", "#2f9f79", "#1a7457", "#094834"] as const;

export const classColor = (classIndex: number): string => MAP_PALETTE[classIndex] ?? MAP_PALETTE[MAP_PALETTE.length - 1];
