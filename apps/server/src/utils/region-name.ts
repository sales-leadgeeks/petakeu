export type RegencyKind = 'kabupaten' | 'kota';

export interface RegionNameKey {
  /** Letters and digits only, without the administrative prefix. */
  key: string;
  /** Null when the text does not say whether it is a kabupaten or a kota. */
  kind: RegencyKind | null;
}

const PREFIX = /^(provinsi|propinsi|prov|prop|kabupaten|kab|kota|kotamadya|administrasi|adm)\b\.?\s*/;

/**
 * Reduces the many spellings of a region ("KAB. KUDUS", "Kabupaten Kudus",
 * "kudus") to one comparable key. "Kabupaten" versus "Kota" is kept apart from
 * the key because it separates real pairs such as Magelang.
 */
export function regionNameKey(value: string): RegionNameKey {
  let rest = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  let kind: RegencyKind | null = null;
  for (let match = PREFIX.exec(rest); match; match = PREFIX.exec(rest)) {
    const remainder = rest.slice(match[0].length);
    // "Kotabaru" and "Kota Baru" are names, not a prefix plus an empty name.
    if (!remainder.trim()) break;
    if (match[1].startsWith('kab')) kind = 'kabupaten';
    else if (match[1].startsWith('kota')) kind = 'kota';
    rest = remainder;
  }
  const key = rest.replace(/\bkep\b\.?/g, 'kepulauan').replace(/[^a-z0-9]/g, '');
  return { key, kind };
}
