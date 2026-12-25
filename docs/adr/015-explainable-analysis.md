# ADR-015: Analysis That Can Be Explained

## Status
Accepted (2026-12-25)

## Context
Petakeu compared, ranked and coloured whatever had been reported. With different regions reporting each month, a national
"-30%" could mean that ten regions were late. Officials also ask which figures look odd and whether the year's target is
within reach, and they have to be able to explain the answer to someone else.

## Decision
1. **A percentage only between equals.** Year on year, month on month and quarter to date (`cmp=yoy|mom|qoq`) are given when
   both sides cover the same regions and months and the earlier side is not zero. Otherwise the answer carries the reason.
   The same function (`services/comparison-service.ts`) serves the map, the analytics page and the totals of a province.
2. **Unusual amounts by median and MAD** over the twelve months before, at a distance of 3.5 or more and with at least six
   months of history (`services/anomaly-service.ts`). Unlike an average, these are not moved by the odd months that are
   looked for. A flag comes in words with the usual range, and is a reason to look, not a verdict.
3. **The year's end by season** (`services/forecast-service.ts`): what came in so far is divided by the part of a year that
   this region usually has by this month, from up to three earlier years without a gap. The range covers its best and worst
   year and the average error that the same method made in those years; that error is shown. With fewer than two such years,
   a gap this year or no target for twelve months there is no projection, and the page says why.
4. **Boundaries travel apart from figures** (`GET /geo/boundaries`). They were 95% of every map response (760 of 800 kB
   compressed) and never change with the month. Browsers keep them. The whole country gets them simplified to about a
   kilometre; one province, or a close look, exactly.

## Alternatives
- **Vector tiles** (`ST_AsMVT`): another renderer in the browser, a tile cache and styles that cannot show our hatching and
  flags as simply. After splitting off the boundaries the map answers within its budget with 514 regions.
- **A statistical forecasting model** (ARIMA, Prophet): needs longer histories than regions have, and nobody at a finance
  agency could check its answer by hand.

## Consequences
- The change of a province is often missing while its regions are still joining. That is the honest answer.
- A tax that moves to another month looks like an anomaly in both months.
