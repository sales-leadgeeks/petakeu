/**
 * The names people use for each revenue type, in one place for column headings,
 * sheet names, titles and the `jenis` column. Words only, lower case.
 */
const NAMES: Record<string, readonly string[]> = {
  pbb_p2: ['pbb p2', 'pbbp2', 'pbb', 'pajak bumi dan bangunan perdesaan dan perkotaan', 'pajak bumi dan bangunan', 'pajak bumi bangunan'],
  bphtb: ['bphtb', 'bea perolehan hak atas tanah dan bangunan'],
  pkb: ['pkb', 'pajak kendaraan bermotor'],
  bbnkb: ['bbnkb', 'bbn kb', 'bea balik nama kendaraan bermotor'],
};
/** Other levies. Some names contain one of the above: PBB-KB is a tax on fuel, not on land. */
const OTHERS: Record<string, readonly string[]> = {
  'PBB-KB': ['pbb kb', 'pbbkb', 'pajak bahan bakar kendaraan bermotor', 'bahan bakar kendaraan bermotor'],
  'Pajak Rokok': ['pajak rokok', 'rokok'],
  'Pajak Air Permukaan': ['pajak air permukaan', 'air permukaan', 'pap'],
  'Pajak Alat Berat': ['pajak alat berat', 'alat berat'],
  'Opsen MBLB': ['opsen mblb', 'opsen pajak mblb', 'mblb', 'mineral bukan logam dan batuan'],
  PBJT: ['pbjt', 'pajak barang dan jasa tertentu', 'pajak hotel', 'pajak restoran', 'pajak hiburan', 'pajak parkir', 'pajak penerangan jalan', 'ppj'],
  'Pajak Reklame': ['pajak reklame', 'reklame'],
  'Pajak Air Tanah': ['pajak air tanah', 'air tanah'],
  'Pajak Sarang Burung Walet': ['sarang burung walet', 'walet'],
  Retribusi: ['retribusi', 'retribusi daerah'],
};
/** Words that may stand next to a type's name in a heading without changing which money it is. */
const NEUTRAL = new Set([
  'opsen', 'pajak', 'target', 'realisasi', 'penerimaan', 'pendapatan', 'setoran', 'nominal', 'nilai', 'jumlah', 'jenis', 'rp',
  'dari', 'bulan', 'ini',
]);
/** Money that is owed, returned or charged on top. A total of these is not the revenue of the type. */
const QUALIFIERS = ['tunggakan', 'piutang', 'denda', 'sanksi', 'restitusi', 'keringanan', 'pengurangan'];

function words(value: string): string {
  return ` ${value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

const longestFirst = (names: readonly string[]) => [...names].sort((a, b) => b.length - a.length);

/** Takes every spelling out of the text: "Pajak Kendaraan Bermotor (PKB)" names one type twice. */
function without(haystack: string, names: readonly string[]): string {
  let rest = haystack;
  for (const name of longestFirst(names)) while (rest.includes(` ${name} `)) rest = rest.replace(` ${name} `, ' ');
  return rest;
}

/** Levies that Petakeu does not tell apart, by the name people know. */
export function otherLevies(value: string): string[] {
  const haystack = words(value);
  return Object.keys(OTHERS).filter((name) => OTHERS[name].some((spelling) => haystack.includes(` ${spelling} `)));
}

/** Codes of every type that the text names. */
export function typesMentioned(value: string): string[] {
  const haystack = Object.values(OTHERS).reduce(without, words(value));
  return Object.keys(NAMES).filter((code) => NAMES[code].some((name) => haystack.includes(` ${name} `)));
}

/** The text with the names of revenue types taken out. */
export function withoutTypes(value: string): string {
  return Object.values(NAMES).reduce(without, words(value)).trim();
}

/** "tunggakan" in "Tunggakan PKB"; null when the text is about the revenue itself. */
export function qualifierIn(value: string): string | null {
  const haystack = words(value);
  return QUALIFIERS.find((word) => haystack.includes(` ${word} `)) ?? null;
}

/** The type a heading stands for: "PKB", "Opsen PKB", "Realisasi BBN-KB"; null for "Denda PKB" or "PKB dan BBNKB". */
export function typeOfHeading(value: string): string | null {
  const [code, ...others] = typesMentioned(value);
  if (!code || others.length > 0) return null;
  const rest = without(words(value), NAMES[code]).trim();
  return rest === '' || rest.split(' ').every((word) => NEUTRAL.has(word)) ? code : null;
}
