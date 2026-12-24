# ADR-012: Versioned Fiscal Rules and One Revenue Model

## Status
Accepted (2026-12-24). Supersedes ADR-003 and amends ADR-006.

## Context
The 15% provincial share was a constant repeated in several services, workers and the materialized view. Some queries read
`amount`, others `gross_amount`, and regions without a report were scored as if they had reported Rp 0. Totals for the same
filter could differ between the map, analytics and exports, and a rate change would have rewritten history.

## Decision
1. **The rate is data.** `fiscal_rules` holds a rate per revenue type, place and range of months. The most specific rule in
   force wins: kabupaten/kota, then province, then national; within one place a rule for one type wins over one for all
   types. The database rejects two equally specific rules for the same month.
2. **Rules are never edited.** A change ends one version and starts the next. A temporary rule is followed by a
   continuation of the one it interrupted. A rule that was wrong from its first month is replaced and kept as void. Every payment stores the rule it was computed with, so past months do not move.
3. **Amounts have one definition.** The view `payment_facts` says what gross, share, net and published mean.
   `mv_payments_with_cut` sums it per region, month and type, and `services/revenue-read-model.ts` is the only code that
   reads it. An integration test compares every surface for the same filter.
4. **Missing is not zero.** A region without a report has `null` everywhere: no class, no rank, no score, no average.
5. **Targets are compared like for like.** Only revenue of the months and types that have a target counts towards it.
6. **Visitors see published data only** (`PUBLIC_REQUIRES_PUBLISHED`). While a correction of a published figure awaits
   publication, they keep seeing the figure published before it. Targets from an upload follow the same rule. Payments from before the approval workflow count as
   published.
7. **Money is exact.** Sums happen in `NUMERIC` or in whole sen (`utils/money.ts`), never in floating point.

## Consequences
- A new rate does not change stored payments. Uploading the same file again applies it, after the usual warnings.
- Province-level payments are no longer accepted, because a province is the sum of its kabupaten/kota. Migration 021 warns
  about existing ones.
- Cached answers carry a version number that every change raises, so an answer computed during a refresh cannot linger.
- Quantile classes are computed per request from the filtered amounts instead of being stored in the view.
