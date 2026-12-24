import { describe, expect, it, vi, afterEach } from 'vitest';

import { reseal, seal, unseal } from './secret-box';
import { matchTotp, newTotpSecret, toBase32, totpCode, totpStep, totpUri } from './totp';

describe('codes from an authenticator app', () => {
  // RFC 6238 appendix B, SHA-1, last six of the eight digits.
  const secret = toBase32(Buffer.from('12345678901234567890'));
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130'],
  ])('match the standard at %i seconds', (seconds, code) => {
    expect(totpCode(secret, totpStep(seconds * 1000))).toBe(code);
    expect(matchTotp(secret, code, null, seconds * 1000)).toBe(totpStep(seconds * 1000));
  });

  it('are accepted one step early or late, and only once', () => {
    const now = 1_111_111_111_000;
    const step = totpStep(now);
    expect(matchTotp(secret, totpCode(secret, step - 1), null, now)).toBe(step - 1);
    expect(matchTotp(secret, totpCode(secret, step + 1), null, now)).toBe(step + 1);
    expect(matchTotp(secret, totpCode(secret, step - 2), null, now)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step + 2), null, now)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step), step, now)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step - 1), step, now)).toBeNull();
    for (const wrong of ['', '12345', '1234567', 'abcdef', '05 471']) expect(matchTotp(secret, wrong, null, now)).toBeNull();
  });

  it('come with a link that apps understand', () => {
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(totpUri('ABC', 'siti+1@contoh.go.id')).toBe(
      'otpauth://totp/Petakeu:siti%2B1%40contoh.go.id?secret=ABC&issuer=Petakeu&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('sealed secrets', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('open only with the same key and purpose, unchanged', () => {
    vi.stubEnv('AUTH_SECRET', 'a'.repeat(32));
    const box = seal('totp', 'rahasia');
    expect(box).not.toContain('rahasia');
    expect(seal('totp', 'rahasia')).not.toBe(box);
    expect(unseal('totp', box)).toBe('rahasia');
    expect(unseal('lain', box)).toBeNull();
    const [iv, tag, body] = box.split('.');
    expect(unseal('totp', [iv, tag, `${body.startsWith('A') ? 'B' : 'A'}${body.slice(1)}`].join('.'))).toBeNull();
    expect(unseal('totp', [iv, tag.slice(0, 6), body].join('.'))).toBeNull();
    expect(unseal('totp', 'bukan kotak')).toBeNull();
    expect(reseal('totp', box)).toBeNull();
    vi.stubEnv('AUTH_SECRET', 'b'.repeat(32));
    expect(unseal('totp', box)).toBeNull();
    expect(reseal('totp', box)).toBeNull();
    vi.stubEnv('AUTH_SECRET_PREVIOUS', 'a'.repeat(32));
    expect(unseal('totp', box)).toBe('rahasia');
    const moved = reseal('totp', box)!;
    vi.stubEnv('AUTH_SECRET_PREVIOUS', '');
    expect(unseal('totp', moved)).toBe('rahasia');
  });
});
