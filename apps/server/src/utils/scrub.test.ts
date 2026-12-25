import { expect, it } from 'vitest';

import { scrub } from './scrub';

it('keeps what helps to find a mistake, and nothing about people', () => {
  const stack = "TypeError: Cannot read properties of undefined (reading 'kpis')\n    at Page (https://petakeu.contoh.go.id/assets/AnalyticsPage-Dk3fA9x2.js?v=1:12:3456)";
  expect(scrub(stack, 4_000)).toBe("TypeError: Cannot read properties of undefined (reading 'kpis')\n    at Page (https://petakeu.contoh.go.id/assets/AnalyticsPage-Dk3fA9x2.js)");
  for (const [text, expected] of [
    ['Siti (siti.rahma+x@dispenda.contoh.go.id) gagal', 'Siti ([email]) gagal'],
    ['Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6Ik.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c', 'Bearer [token]'],
    ['petakeu_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-Ab', '[secret]'],
    ['upload 0b9f3c1e-1111-4222-8333-944455556666', 'upload [id]'],
    ['NIP 19850101 201001 1 001, telepon 0812-3456-7890', 'NIP [number], telepon [number]'],
    ['https://x.id/reset-password#token=abc dan /map?email=a', 'https://x.id/reset-password dan /map?email=a'],
  ]) expect(scrub(text, 500)).toBe(expected);
  expect(scrub('a '.repeat(500), 100)).toHaveLength(100);
});

it('takes no longer for a text that was made to be slow', () => {
  const nasty = ['a', 'a-', '1', '1 ', 'a.', 'a@', 'https://', 'a'.repeat(19) + '.', '0a-', '\n', '. '].map((part) => part.repeat(1_000_000 / part.length));
  const start = performance.now();
  for (const text of nasty) expect(scrub(text, 4_000).length).toBeLessThanOrEqual(4_000);
  expect(performance.now() - start).toBeLessThan(500);
});
