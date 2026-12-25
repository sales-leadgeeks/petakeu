# Integration API

Other systems read published figures from Petakeu with a key, and can be called when new figures are published. Administrators manage both on `/admin/integrations`.

The contract is the OpenAPI document at `/api/integration/v1/openapi.json`, with a copy in [`docs/api`](api/integration-v1.openapi.json).

## Reading

```bash
curl -H "Authorization: Bearer $PETAKEU_KEY" "https://petakeu.example.go.id/api/integration/v1/revenue?period=2026-09&province=73"
```

| Address | Answers | Permission |
|---|---|---|
| `/regions` | Provinces and kabupaten/kota with BPS and Kemendagri codes | — |
| `/revenue-types` | Codes and names | — |
| `/periods` | Months with figures, and since when the latest of them can be read | — |
| `/revenue?period=` | Gross, provincial share and net per kabupaten/kota, also by type | `revenue:read` |
| `/targets?period=` | Targets per kabupaten/kota | `targets:read` |

- Only published figures, whatever the key. A correction that waits for approval does not show.
- `null` means not reported, `"0.00"` a reported zero. Amounts are text, so that nothing is rounded on the way.
- Regions are named by their BPS code. A key limited to some regions only ever sees those.
- Answers carry an `ETag`. Sent back as `If-None-Match` it gives 304 while nothing has changed. A new rule for the provincial share and a target set by hand change figures without a webhook, so ask now and then even with one.

## Keys

- Shown once, stored as a SHA-256 hash, valid for a year at most. The app shows the last four characters and the last use.
- Each key has its own number of requests per minute (120 unless chosen otherwise), apart from everyone else behind the same address. Above it the answer is 429 with `Retry-After`.
- To replace a key, make the new one, install it, then revoke the old one. Administrators are told two weeks before a key ends.
- Keys belong to the agency, not to the person who made them, so they go on working when that person leaves. The page points such keys out.

## Webhooks

After a publication that changed what the public can read, Petakeu sends a `POST` with this body to every webhook:

```json
{ "type": "period.published", "timestamp": "2026-10-05T03:12:00.000Z", "data": { "periods": ["2026-09"], "regionCodes": ["7371"] } }
```

It says what changed, not the figures. The call goes out once `/revenue` already gives the new ones.

- Calls are signed as [Standard Webhooks](https://www.standardwebhooks.com) describes, which has libraries for most languages. Check the signature over the body as it arrived, before parsing it, and refuse a `webhook-timestamp` older than five minutes.
- Any 2xx answer within ten seconds counts as received. Redirects are not followed.
- Anything else is tried again after 1, 5, 30 and 120 minutes and after 6 and 15 hours. After that the call is on `/admin/failed-work`.
- The button "Uji" sends the type `ping`, once. Ignore types you do not know.
- A call can arrive twice, always with the same `webhook-id`, and calls can arrive in another order than they were made. So read the figures anew each time instead of keeping count.
- Addresses must be public and use HTTPS. For systems inside the agency's network, name their hosts in `WEBHOOK_PRIVATE_HOSTS`.

## Changing the contract

The answers are defined once, in `apps/server/src/types/integration.ts`. The document is made from them, and the tests compare real answers with them. After a change, run this and commit the copy:

```bash
UPDATE_OPENAPI=1 pnpm --filter @petakeu/server test integration-openapi
```

New fields may be added to version 1. Removing one, or changing what it means, needs `/api/integration/v2`.
