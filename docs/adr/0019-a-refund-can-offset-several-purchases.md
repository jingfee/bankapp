---
status: accepted
---

# A refund can offset several purchases

Amends [0006](0006-offset-refunds-count-in-the-purchases-month.md), which assumed a refund offsets exactly one purchase.

An employer pays back several work expenses in one sum, and not always in full (the owner may bear 10% of one). The purchases differ in subcategory and amount, and could differ in share and month. So a refund is divided into **offset amounts**, one per purchase, and each offset amount behaves as a whole refund did under ADR 0006: it takes its purchase's subcategory, share and month. The refund stays one row (ADR 0001) and never has categories the owner chooses; every category stays derived from a purchase. The link is many-to-many: a purchase can still have several refunds.

Rules:

- A refund's offset amounts add up to exactly its full amount. A payment that is only partly a refund (a salary with expenses folded in) cannot be offset; revisit if that happens.
- An offset amount is at most what of its purchase other refunds have not already offset, so a purchase never adds up to less than 0 kr. The one exception: when Replace swaps a manual purchase for a bank transaction a little smaller, the offset amount is kept as it is.
- When the owner picks several purchases, each is prefilled with what is left of it in the order picked, the last taking the rest; the owner can change any amount. The offset can be edited later.
- Removing all links, or a purchase being deleted (a manual transaction, or a bank deleted for good), ends the whole offset. A refund that offset one purchase keeps its category as before; one that offset several is guessed again and, if from November 2026 on, goes to Review.

## Considered Options

- **Allow several purchases only when they share subcategory and share:** keeps one category on the refund, but blocks the case that prompted this and still needs a rule for the month.
- **The refund follows one lead purchase, the others only shown as links:** simple, but the other purchases' totals are wrong.
- **Let the refund carry an unassigned rest under its own category:** would allow the salary case, at the cost of a refund having both derived and own categories and a second kind of Review item. Deferred until it is needed.

## Consequences

- The link moves from `transactions.offsets_transaction_id` to a table of (refund, purchase, amount). Existing links become one offset amount equal to the refund's full amount. Existing purchases whose refunds already add up to more than them are kept as they are; the limit is checked only when the owner saves an offset, so the move changes no past month.
- Overview totals, drill-downs, owner's part and the settlement balance count each offset amount separately; owner's part is rounded per offset amount.
- The purchase picker can no longer rank by closeness of amount alone, since a refund may be larger than any single purchase; it lists purchases by date, within 90 days before the refund, closest amount match first when one fits within max(2 kr, 2%).
