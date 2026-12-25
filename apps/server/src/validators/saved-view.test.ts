import { describe, expect, it } from 'vitest';

import { savedViewChangeSchema, savedViewCreateSchema, savedViewParams } from './saved-view';

describe('saved view input', () => {
  it('trims the name, and is private unless asked otherwise', () => {
    expect(savedViewCreateSchema.parse({ page: 'map', name: '  Kota Bandung ' })).toEqual({ page: 'map', name: 'Kota Bandung', params: {}, visibility: 'private' });
    expect(savedViewCreateSchema.safeParse({ page: 'map', name: 'a'.repeat(80) }).success).toBe(true);
  });

  it.each([
    [{ page: 'map', name: 'a'.repeat(81) }, /paling panjang 80/], [{ page: 'map', name: '   ' }, /wajib diisi/], [{ page: 'map' }, /wajib diisi/],
    [{ page: 'reports', name: 'x' }, /tidak dikenal/], [{ page: 'map', name: 'x', visibility: 'semua' }, /pribadi atau tim/],
  ])('refuses %o', (input, message) => {
    expect(savedViewCreateSchema.safeParse(input).error?.issues[0].message).toMatch(message);
  });

  it('keeps to the filters of each page', () => {
    expect(savedViewParams('map', { period: '2025-06', region: 'Kota Bandung' })).toEqual({ period: '2025-06', region: 'Kota Bandung' });
    expect(savedViewParams('analytics', { from: '2025-01', to: '', prov: 'a,b', rank: 'growth' })).toEqual({ from: '2025-01', to: '', prov: 'a,b', rank: 'growth' });
    for (const [page, params] of [['map', { rank: 'growth' }], ['analytics', { region: 'Bandung' }], ['analytics', { rank: 'bogus' }], ['analytics', { from: '2025-13' }], ['map', { period: 1 }]] as const) {
      expect(() => savedViewParams(page, params), JSON.stringify(params)).toThrow('Filter tampilan tidak valid');
    }
  });

  it('changes only what is named, and at least something', () => {
    expect(savedViewChangeSchema.parse({ visibility: 'team' })).toEqual({ visibility: 'team' });
    expect(savedViewChangeSchema.safeParse({}).success).toBe(false);
    expect(savedViewChangeSchema.safeParse({ user_sub: 'x' }).success).toBe(false);
  });
});
