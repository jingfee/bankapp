---
status: accepted
---

# Settlement periods are calendar months

Supersedes [0014](0014-settlement-periods-are-months-the-owner-closes.md), which made a period a month the owner closes by hand (_Avsluta månad_), ending at a closing date that defaulted to the latest settlement.

0014 rejected plain calendar months because the partner's settlement often arrives near or after month end, so a month would look unsettled although it was paid. In use, the owner reads a period as a record of what was shared that month, to keep and to show the partner, not as a check that it was paid. Closing did nothing else: it never changed the settlement balance, the overview, or what was paid; it only stored where one period ended and wrote the period's Excel report. So the manual step bought a boundary the owner does not need.

A period is now the calendar month of each transaction's date. Nothing is stored for it: the Delat page groups the running balance's history (ADR 0008) by month, showing for each the balance carried in, the partner's part of each transaction, the settlements and the balance carried out. The Delat page shows one month at a time in a period card with a month stepper and picker, opening on the current month (or the `?manad=yyyy-MM` one). The current month is marked _Pågår_, with the live balance in place of a carried-out balance and no report. A month whose settlement arrived before its last days normally carries out a small balance, paid by the next month's settlement.

The Excel report of the previous month is written after every scheduled sync, so it follows late bookings while they still arrive; a report keeps its name, so each month has one file. Older months are not written again: the Delat page downloads their report on demand (`GET /settlement/periods/:month/report`), built with the current figures and not saved on the server, so the scheduled rewrite stays the only writer.

## Considered Options

- **Keep 0014, but have the app close the month itself with its usual defaults:** removes the reminder, keeps a boundary at the settlement; rejected because the owner does not use the periods to check payment, so the boundary is not worth its table, undo rule and warnings.
- **Write each report once, on the 1st or a few days later:** misses late card bookings, or needs a delay to tune.
- **Drop periods altogether, keeping only the live balance:** the monthly record of what was shared is what the owner does use.

## Consequences

- `settlement_months`, the closing date, _Avsluta månad_, _Ångra avslut_ and the 7-day warnings on Delat and the overview are removed. The settlement balance is unchanged.
- The November 2026 close is dropped; November's report is written again as a calendar month, replacing the old file of the same name.
- A past month's figures can still change when a transaction books late; reports older than the previous month are not rewritten, and a download shows the current figures.
