import { describe, expect, it } from 'vitest';

import { differences, merge, neverFilled, pack, shapeOf, unpack } from '../../../../scripts/lib/json-shape.mjs';

describe('shapes of answers', () => {
  const real = [{ id: 'a', at: '2026-01-02T03:04:05.000Z', period: '2026-01', amount: 5, note: null, tags: ['x'] }, { id: 'b', at: '2026-01-02T03:04:05Z', period: '2026-02', amount: null, note: 'halo', tags: [], extra: true }];
  const shape = merge(shapeOf({ data: real, months: { '2026-01': 1 } }), shapeOf({ data: [], months: {} }));

  it('tell what an answer has too much, too little or of another kind', () => {
    const of = (data: unknown, months: unknown = {}) => differences(shapeOf({ data, months }), shape);
    expect(of(real, { '2026-03': 7 })).toEqual([]);
    expect(of([])).toEqual([]);
    expect(of([{ ...real[0], amount: '5', period: '2026-01-01', invented: 1 }])).toEqual(['.data[].period is date, not period', '.data[].amount is string, not null or number', '.data[].invented does not exist']);
    const { note: _note, ...without } = real[0];
    expect(of([without])).toEqual(['.data[].note is missing']);
    // Also when only some of the entries lack it.
    expect(of([without, real[0]])).toEqual(['.data[].note is missing']);
    expect(of(real, { '2026-03': 'x' })).toEqual(['.months{} is string, not number']);
    expect(differences(shapeOf({ data: null, months: {} }), shape)).toEqual(['.data is null, not list']);
  });

  it('survive being written to a file', () => {
    expect(unpack(JSON.parse(JSON.stringify(pack(shape))))).toEqual(shape);
    expect(pack(shape)).toMatchObject({ is: 'object', keys: { data: { is: 'list', items: { keys: { amount: 'null|number', extra: 'boolean?' } } } } });
  });

  it('say where nothing was seen', () => {
    expect(neverFilled(shapeOf({ a: [], b: [{ c: [] }, { c: [1] }] }))).toEqual(['.a[]']);
  });
});
