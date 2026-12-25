import { describe, expect, it } from 'vitest';

import { recipientDomains } from '../config/recipient-domains';

import { isAllowedRecipient } from './schedule-recipients';

describe('recipients of scheduled reports', () => {
  it('are only the owner until domains are named', () => {
    expect(isAllowedRecipient('Dewi@Contoh.go.id', 'dewi@contoh.go.id', [])).toBe(true);
    expect(isAllowedRecipient('lain@contoh.go.id', 'dewi@contoh.go.id', [])).toBe(false);
  });

  it.each([
    ['a@jatengprov.go.id', true], ['a@bapenda.jatengprov.go.id', false], ['a@kudus.go.id', false],
    ['a@bapenda.kudus.co.id', true], ['a@co.id', false], ['a@evilco.id', false], ['a@co.id.evil.com', false], ['"x@jatengprov.go.id"@evil.com', false],
  ])('%s -> %s', (address, allowed) => expect(isAllowedRecipient(address, 'dewi@contoh.go.id', ['jatengprov.go.id', '*.co.id'])).toBe(allowed));

  it('are checked when the server starts', () => {
    expect(recipientDomains({ REPORT_SCHEDULE_RECIPIENT_DOMAINS: ' JatengProv.go.id, *.go.id ' })).toEqual(['jatengprov.go.id', '*.go.id']);
    expect(recipientDomains({})).toEqual([]);
    for (const wrong of ['*', 'go', '@kudus.go.id', 'kudus.*.id', 'https://kudus.go.id']) expect(() => recipientDomains({ REPORT_SCHEDULE_RECIPIENT_DOMAINS: wrong }), wrong).toThrow(/is not a domain/);
  });
});
