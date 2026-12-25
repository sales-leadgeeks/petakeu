import { expect, it } from 'vitest';

import { envFlag } from './env-flag';

it('reads the usual spellings of on and off, and refuses others', () => {
  for (const value of ['true', 'TRUE', ' true ', '1', 'yes', 'on']) expect(envFlag('SAKLAR', { SAKLAR: value })).toBe(true);
  for (const value of [undefined, '', 'false', 'False', '0', 'no', 'off']) expect(envFlag('SAKLAR', { SAKLAR: value })).toBe(false);
  for (const value of ['ya', 'tru', '2']) expect(() => envFlag('SAKLAR', { SAKLAR: value })).toThrow('SAKLAR must be true or false');
});
