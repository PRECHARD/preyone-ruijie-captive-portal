# POS offline strategy — decision record (Phase 3, 2026-12-13)

## Decision

**Option A for now: honest online-only.** The till requires a connection to
record sales and settle payments. Nothing is queued locally, and the UI says
so plainly:

- the topbar sync pill shows **Synced / Offline** (dot + label, dot-only on
  narrow tills);
- an **offline banner** appears under the topbar the moment the browser goes
  offline: *"You're offline. The till needs a connection to record sales and
  settle payments… nothing is queued locally."*

## Why not offline selling yet

1. **Payments are provider-confirmed.** Mobile-money parts settle through
   Pesepay intents with server-side idempotency (`intentId` single-use). An
   offline queue would have to reconcile ambiguous intents later — the exact
   class of bug that corrupts a cash-up.
2. **PIN auth is server-checked.** Caching credentials on a shared till to
   sell offline widens the fraud surface (a departed cashier's PIN would keep
   working until sync).
3. **Stock and ledger are authoritative on the server.** Offline sales would
   oversell stock and diverge the ledger; both need a conflict policy first.
4. **Receipts are server-numbered.** Offline receipts would need provisional
   numbers and a renumbering story customers can trust.

## What would unblock Option B (offline queue)

- Idempotency keys on checkout (client-generated sale UUID, server dedupe).
- Cash-only offline mode first (no provider intents), clearly badged receipts.
- Signed, expiring offline PIN capability issued at login.
- A sync worker with visible pending-sale state and a manager review queue.
- A conflict policy for stock (sell-through with negative-stock warning).

## Revisit trigger

Revisit when a merchant loses trading hours to connectivity, or when the
idempotency-key work lands for another reason. Until then, Option A keeps the
books provably consistent.
