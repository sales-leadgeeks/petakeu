/**
 * The names people use for each revenue type, in one place for column headings,
 * sheet names, titles and the `jenis` column. Words only, lower case.
 */
const NAMES: Record<string, readonly string[]> = {
  pbb_p2: ['pbb p2', 'pbbp2', 'pbb', 'pajak bumi dan bangunan', 'pajak bumi bangunan'],
  bphtb: ['bphtb', 'bea perolehan hak atas tanah dan bangunan'],
  pkb: ['pkb', 'pajak kendaraan bermotor'],
  bbnkb: ['bbnkb', 'bbn kb', 'bea balik nama kendaraan bermotor'],
};
/** Words that may stand next to a type's name in a heading without changing which money it is. */
const NEUTRAL = new Set(['opsen', 'pajak', 'target', 'realisasi', 'penerimaan', 'pendapatan', 'setoran', 'nominal', 'nilai', 'jumlah', 'jenis', 'rp']);

function words(value: string): string {
  return ` ${value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

/** Codes of every type that the text names. */
export function typesMentioned(value: string): string[] {
  const haystack = words(value);
  return Object.keys(NAMES).filter((code) => NAMES[code].some((name) => haystack.includes(` ${name} `)));
}

/** The type a heading stands for: "PKB", "Opsen PKB", "Realisasi BBN-KB"; null for "Denda PKB" or "PKB dan BBNKB". */
export function typeOfHeading(value: string): string | null {
  const [code, ...others] = typesMentioned(value);
  if (!code || others.length > 0) return null;
  const name = [...NAMES[code]].sort((a, b) => b.length - a.length).find((candidate) => words(value).includes(` ${candidate} `))!;
  const rest = words(value).replace(` ${name} `, ' ').trim();
  return rest === '' || rest.split(' ').every((word) => NEUTRAL.has(word)) ? code : null;
}
