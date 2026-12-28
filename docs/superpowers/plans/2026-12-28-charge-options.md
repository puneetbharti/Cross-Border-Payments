# Charge options (SHA / OUR / BEN) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let visitors compare SHA, OUR and BEN for every bank-wire route,
ranked by the rupees that arrive for the same total out of their account.

**Architecture:**
- A pure solver finds the transfer amount `P` that fits inside the total the
  visitor typed.
- Each European bank gains published OUR and BEN prices, or a reason there
  isn't one.
- `computeSenderAddOn` turns a sender, a total and an option into an add-on.
  `computeCombinedRoute` then works out the net from the transfer amount and
  whichever fees are deducted on the way.
- The page holds the option in state, re-ranks the table and the grid, and
  shows all three options for the selected route.
- No server or API change.

**Tech Stack:** Next.js 16 (client component `app/page.tsx`), TypeScript,
Jest (next/jest), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-28-charge-options-design.md`

## Global Constraints

**Content rules**
- The words interbank, mid-market, frankfurter and ECB must stay off the page.
  The existing e2e test checks this.
- Every OUR and BEN price comes from the bank's own published price list,
  with a `source: { url, asOf }`. The one estimate allowed is
  `INTERMEDIARY_FEE_ESTIMATE` (€18.15), and it must be labelled as an
  estimate.
- `"not_offered"` is used only when the price list says so explicitly.
  Anything that can't be confirmed is `"not_published"`.

**Behaviour rules**
- The default option is `"SHA"`, so the page looks the same until the visitor
  changes it.
- The option doesn't apply to Wise or Revolut. Their numbers must not change.
- The Indian bank's inward fee applies under all three options.

**Working rules**
- Tests and comments quote short extracts from price lists, never whole
  documents, because the repo is public.
- When fetching price lists:
  - don't spoof a browser user agent;
  - don't get around a block;
  - don't use third-party mirrors.
  If a list can't be read, the option is `"not_published"`.
- Run Node with `eval "$(fnm env)"` (Node 22). For the e2e and app server, use
  `next build` + `next start`, never `next dev`.
- Commit each task on `feature/charge-options` with the trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push or open a
  PR only when the user asks.

## Review Focus

1. **Amount smaller than the charges**, e.g. €5 with a €10 minimum fee. Show
   no negative rupees: the route says "too small to cover the charges" and
   sorts last. Tested in Task 3 and Task 4.
2. **A fee step that leaves part of the total unspent**, e.g. ING, where
   anything over €500 costs at least €20. The page shows the real total paid,
   which is less than the amount typed. Tested in Task 1 and Task 3.
3. **Switching to a sender that doesn't offer the chosen option, then back.**
   The visitor's choice comes back, because the fallback to SHA is derived,
   not stored. Tested in Task 4.
4. **Wise or Revolut selected while OUR is chosen.** The dropdown is hidden,
   the figures are identical to SHA, and Wise and Revolut rows in the grid
   don't change. Tested in Task 4.
5. **Large amounts above a fee cap** (comdirect max €51.90, KBC max €145.20).
   The solver handles the flat part above the cap. Tested in Task 1.

---

### Task 1: Transfer-amount solver

**Files:**
- Create: `lib/domain/transferAmount.ts`
- Test: `tests/domain/transferAmount.test.ts`

**Interfaces:**
- Produces:
  `solveTransferAmount(totalFromCurrency: number, chargedOnTop: (transfer: number) => number): number`
  - Returns the largest whole-cent `P` (≥ 0) with `P + chargedOnTop(P) ≤ total`.
  - Returns `0` when even `chargedOnTop(0)` exceeds the total.
  - Assumes `P + chargedOnTop(P)` never decreases as `P` grows. This holds
    for every bank's fees, because steps only go up.

- [ ] **Step 1: Write the failing tests**

```ts
import { solveTransferAmount } from "../../lib/domain/transferAmount";
const permilleMin = (pm: number, min: number) => (p: number) => Math.max((p * pm) / 1000, min);

describe("solveTransferAmount", () => {
  it("nothing on top: the whole total is transferred", () => expect(solveTransferAmount(1000, () => 0)).toBe(1000));
  it("flat €10: 990", () => expect(solveTransferAmount(1000, () => 10)).toBe(990));
  it("1.5‰ min €10, in the minimum range: 990", () => expect(solveTransferAmount(1000, permilleMin(1.5, 10))).toBe(990));
  it("1.5‰ min €10 at €20,000: 19,970.04 (fee on the transfer, not the total)", () =>
    expect(solveTransferAmount(20000, permilleMin(1.5, 10))).toBe(19970.04));
  it("fee cap: comdirect clamp(1.5‰, 7.90, 51.90) at €100,000 → 99,948.10", () =>
    expect(solveTransferAmount(100000, (p) => Math.min(Math.max((p * 1.5) / 1000, 7.9), 51.9))).toBe(99948.1));
  it("fee step: ING (≤€500 €10, else max(1.5‰, €20)) at €515 → 500, leaving €5 unspent", () =>
    expect(solveTransferAmount(515, (p) => (p <= 500 ? 10 : Math.max((p * 1.5) / 1000, 20)))).toBe(500));
  it("total below the minimum charge: 0", () => expect(solveTransferAmount(5, () => 10)).toBe(0));
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx jest tests/domain/transferAmount.test.ts`
Expected: FAIL, "Cannot find module".

- [ ] **Step 3: Implement `solveTransferAmount`**

Use a binary search over whole cents in `[0, round(total × 100)]`. Compare in
cents so there are no float edge cases: `Math.round((p + fee(p)) * 100) <= totalCents`.

- [ ] **Step 4: Run and see them pass**

Run: `npx jest tests/domain/transferAmount.test.ts`
Expected: 7 tests pass.

- [ ] **Step 5: Commit**: `Add a solver for the transfer amount that fits a total`.

---

### Task 2: Published OUR and BEN prices for the 9 European banks

**Files:**
- Modify: `lib/sources/europeanBanks.ts` (types, plus `our` and `ben` on every
  entry in `EUROPEAN_BANKS`)
- Test: `tests/sources/europeanBanks.test.ts` (create)

**Interfaces:**
- Produces, exported from `lib/sources/europeanBanks.ts`:
  ```ts
  export type ChargeOption = "SHA" | "OUR" | "BEN";
  export type OptionUnavailable = "not_offered" | "not_published";
  export interface PriceSource { url: string; asOf: string }
  export interface OurPrice {
    fee: SenderFeeFn;                              // the bank's own OUR fee
    // Intermediary charges: published up front, or billed afterwards
    // (then INTERMEDIARY_FEE_ESTIMATE is used).
    surcharge: { kind: "published"; fee: SenderFeeFn } | { kind: "billed_afterwards" };
    source: PriceSource;
  }
  export interface BenPrice { fee: SenderFeeFn; source: PriceSource }
  // EuropeanBank gains:
  our: OurPrice | OptionUnavailable;
  ben: BenPrice | OptionUnavailable;
  ```
  The existing `fee` stays: it is the SHA fee.

- [ ] **Step 1: Research.** For each bank, open its price list at
  `source.url`, or the current version on the same domain. Find the rules for
  an online EUR transfer to a non-EEA country (India) under OUR and BEN.
  - Record each figure with a comment that quotes the section and the line,
    in the same style as the existing SHA comments.
  - Decide each option as:
    - `OurPrice` / `BenPrice` when the list gives the price;
    - `"not_offered"` only when the list says the option isn't available;
    - `"not_published"` otherwise.
  - For OUR, use `surcharge: { kind: "published" }` only when the list gives
    a figure for the intermediary charges. KBC gives "Correspondentkosten",
    €18.15 for India. Use `"billed_afterwards"` when the list says
    third-party charges are billed later.
  - Write a short table in the ledger or task notes: bank, OUR, BEN, and a
    one-line quote for each. Task 4 uses it to pick e2e examples.

- [ ] **Step 2: Write the failing tests**
  - `every bank declares our and ben`: each value is an object with `fee` and
    `source`, or one of the two strings.
  - `every published OUR/BEN price cites a price list on the bank's own site`:
    the `source.url` host equals the host of the bank's SHA `source.url`, or is
    a subdomain of the bank's own domain, and `asOf` matches
    `/^\d{4}-\d{2}-\d{2}$/`.
  - One `it` per bank and per published option. Each pins the fee at €1,000,
    plus one amount on the other side of any step or cap, using the figures
    quoted in Step 1. For example:
    `expect((kbc.our as OurPrice).surcharge).toEqual({ kind: "published", fee: expect.any(Function) })`
    and `expect(((kbc.our as OurPrice).surcharge as {fee: SenderFeeFn}).fee(1000)).toBe(18.15)`.
  - `the SHA fees are unchanged`: `fee(1000)` for every bank matches today's
    value. Compute these before editing, with a one-off `node` call, and
    hard-code them in the test.

- [ ] **Step 3: Run and see them fail**

Run: `npx jest tests/sources/europeanBanks.test.ts`
Expected: FAIL, because `our` and `ben` are undefined.

- [ ] **Step 4: Add the types and the researched `our` and `ben` values.** Also
  update the file's header comment, which currently describes SHA only.

- [ ] **Step 5: Run and see them pass, along with the whole suite**

Run: `npx jest`
Expected: all pass. The existing 244 tests are untouched.

- [ ] **Step 6: Commit**: `Record each bank's published OUR and BEN prices`.

---

### Task 3: Sender add-on and combined route per charge option

**Files:**
- Modify: `lib/sources/sampleSenders.ts`, `lib/domain/routeRanking.ts`
- Test: `tests/sources/sampleSenders.test.ts`, `tests/domain/routeRanking.test.ts`

**Interfaces:**
- Consumes: `solveTransferAmount` (Task 1); `ChargeOption`,
  `OptionUnavailable`, `OurPrice`, `BenPrice` and `INTERMEDIARY_FEE_ESTIMATE`
  (Task 2).
- Produces:
  - In `lib/sources/sampleSenders.ts`, re-export `ChargeOption` and
    `OptionUnavailable`, and add:
    ```ts
    export function computeSenderAddOn(senderId: string, totalFromCurrency: number, option?: ChargeOption): SenderAddOn | { unavailable: OptionUnavailable };
    // option defaults to "SHA" and is ignored for Wise and Revolut.
    export function chargeOptionAvailability(senderId: string): Record<ChargeOption, "available" | OptionUnavailable> | null; // null for Wise and Revolut
    ```
  - `SenderAddOn` and `SenderAddOnInput` (in `routeRanking.ts`) gain:
    ```ts
    chargeOption: ChargeOption | null;     // null for Wise and Revolut
    transferAmountFromCurrency: number;    // P; equals the total for BEN, Wise and Revolut
    senderFeeDeducted: boolean;            // true for BEN, Wise and Revolut; false for SHA and OUR (paid on top)
    intermediaryPaidUpFront: boolean;      // true for OUR
    intermediaryIsEstimate: boolean;       // false only for OUR with a "published" surcharge, and for Wise and Revolut
    ```
    `feeFromCurrency` stays the sender bank's own fee. `intermediaryFeeFromCurrency`
    is the €18.15 estimate under SHA and BEN, the surcharge under OUR, and 0
    for Wise and Revolut.
  - `CombinedRoute` gains `chargeOption`, `transferAmountFromCurrency`,
    `totalPaidFromCurrency` (transfer + fees paid on top, which can be below
    the total typed), `intermediaryPaidUpFront`, `intermediaryIsEstimate` and
    `tooSmall: boolean`.
  - `sortPairingGrid`'s callback now returns `number | null`. `null` (not
    offered or not published) sorts after every number.

**How the add-on is built** (`P` comes from `solveTransferAmount`):

| option | charged on top, given to the solver | deducted on the way |
|---|---|---|
| SHA | `bank.fee(p)` | estimate |
| OUR | `our.fee(p) + surcharge(p)`, where surcharge is the published `fee(p)` or 18.15 | none |
| BEN | nothing (`P` = total) | `ben.fee(total)`, estimate |

**`computeCombinedRoute` net:**
`netSend = transfer − (senderFeeDeducted ? fee : 0) − (intermediaryPaidUpFront ? 0 : intermediary) − receiverFee`.
When `netSend ≤ 0`, the route has `tooSmall: true`, and `amountReceived`,
`netSendFromCurrency` and `rateMarkupToCurrency` are 0. The rate logic is
unchanged.

- [ ] **Step 1: Write the failing tests**
  - In `routeRanking.test.ts`:
    - Extend the `wire()` helper with the new fields, defaulting to SHA:
      `transferAmountFromCurrency` = amount − fee, `senderFeeDeducted: false`,
      `intermediaryPaidUpFront: false`, `intermediaryIsEstimate: true`.
      Existing tests keep their figures.
    - `OUR: nothing deducted on the way but the receiver's fee`: transfer
      961.85, fee 20, surcharge 18.15 up front, receiver fee 7, rate 89.1 →
      `amountReceived` = 954.85 × 89.1 and `totalPaidFromCurrency` = 1000.
    - `BEN: the sender's fee comes off the transfer`: transfer 1000, fee
      11.55 deducted, 18.15 estimate, receiver fee 7 → net 963.3, the same as
      the existing SHA example.
    - `tooSmall`: transfer 0, OUR → `tooSmall` true and `amountReceived` 0.
      Also SHA at €5 with a €10 fee → `tooSmall` true and never negative.
    - `sortPairingGrid puts senders with no figures last`: a callback
      returning `null` for sender "b" → order `["a", "c", "b"]` when a > c.
  - In `sampleSenders.test.ts`:
    - `defaults to SHA and matches today's figures`: for `deutsche-bank` at
      1000, `feeFromCurrency` 11.55, `intermediaryFeeFromCurrency` 18.15,
      `transferAmountFromCurrency` 988.45. Use the bank's actual id from
      `EUROPEAN_BANKS`.
    - `OUR at KBC uses its published surcharge`: `intermediaryIsEstimate`
      false, `intermediaryFeeFromCurrency` 18.15, `intermediaryPaidUpFront`
      true.
    - `OUR at a bank that bills intermediaries afterwards uses the estimate`:
      pick one from the Task 2 table, if there is one. `intermediaryIsEstimate`
      true.
    - `an option the bank doesn't offer returns unavailable`: pick from the
      Task 2 table. If every bank offers every option, assert the
      `{ unavailable }` shape through `chargeOptionAvailability` on a bank
      marked `"not_published"`.
    - `Wise and Revolut ignore the option`: `computeSenderAddOn("wise", 1000, "OUR")`
      deep-equals `computeSenderAddOn("wise", 1000)`, with `chargeOption` null.
    - `ING at €515 SHA pays €510 in total` (Review Focus 2): build the route
      with `computeCombinedRoute` → `totalPaidFromCurrency` 510.

- [ ] **Step 2: Run and see them fail**

Run: `npx jest tests/domain/routeRanking.test.ts tests/sources/sampleSenders.test.ts`
Expected: FAIL, because the new fields and the third parameter don't exist.

- [ ] **Step 3: Implement** the add-on, the availability helper, the
  combined-route changes and `sortPairingGrid`'s `null` handling, as in the
  Interfaces block and the table above.

- [ ] **Step 4: Run the whole suite**

Run: `npx jest && npx tsc --noEmit`
Expected: all pass and no type errors. `app/page.tsx` still compiles,
because it calls `computeSenderAddOn` with two arguments. If narrowing the
`{ unavailable }` union breaks the page, narrow it there and leave a TODO
for Task 4.

- [ ] **Step 5: Commit**: `Work out sender charges per SHA/OUR/BEN option`.

---

### Task 4: Page: the charge dropdown, re-ranking, the breakdown and the grid

**Files:**
- Modify: `app/page.tsx`
- Test: `e2e/calculator.spec.ts`, and `e2e/seeded.spec.ts` where it needs
  exact figures

**Interfaces:**
- Consumes: `computeSenderAddOn(senderId, total, option)`,
  `chargeOptionAvailability`, `ChargeOption` and the new `CombinedRoute`
  fields (Task 3).

**Behaviour:**
- **State.** `const [chargeOption, setChargeOption] = useState<ChargeOption>("SHA")`.
  - The effective option is derived: `chargeOption` if the current sender
    offers it, otherwise `"SHA"`. This is what makes Review Focus 3 work,
    because the visitor's choice is never overwritten.
  - It drives `routes`, `PairingGrid` and `CostBreakdown`.
- **Dropdown.**
  - Placed next to the "send from" choice: `<select aria-label="Charges">`
    with three options:
    - `SHA: shared`
    - `OUR: you pay all charges`
    - `BEN: recipient pays all charges`
  - An option the sender doesn't offer is `disabled`, with ` (not offered by
    {bank})` or ` (price not published by {bank})` added to its label.
  - The dropdown isn't rendered when `chargeOptionAvailability` returns `null`
    (Wise, Revolut).
- **Fallback line.** Shown only when the effective option differs from the
  chosen one:
  - `{bank} doesn't offer {OPT} to India, so this shows SHA.`
  - or `{bank} doesn't publish an {OPT} price, so this shows SHA.`
- **Too small.** A route with `tooSmall` shows `too small to cover the
  charges` instead of rupees and sorts last.
- **Breakdown** (`CostBreakdown`), for bank wires:
  - **OUR**, under the sender rows: `transfer amount {eur2(P)} + {eur2(charges)} charges paid by you`.
  - **Intermediary row:**
    - Under OUR, it's labelled `Paid up front`, not `Deducted in transit`.
    - Its note is one of:
      - `estimate: billed to you afterwards; KBC's correspondent charge for India` (OUR, estimate)
      - `published by {bank}: correspondent charges for India` (OUR, published)
      - the existing estimate note (SHA, BEN)
  - **BEN:** the sender fee row is labelled `Deducted from the transfer`.
  - **Inward-fee note under OUR:** `many Indian banks take this even when you pay all charges`.
  - **Comparison line** below the rows:
    `Compare charge options for this route:` followed by
    `SHA ₹x · OUR ₹y · BEN ₹z`.
    - An unavailable option shows `not offered by this bank` or `price not published`.
    - A too-small option shows `too small`.
    - The effective option is visually marked, e.g. bold.
- **Grid.**
  - `PairingGrid` takes `chargeOption`. Bank rows use it and pass `null` to
    `sortPairingGrid` when it's unavailable.
  - Such cells show `not offered` or `not published`, and are left out of the
    `lo`/`hi` heat range.
  - Wise and Revolut rows are unchanged.
- **Footnote.** Add one line:
  `SHA: you pay your bank's fee and the rest comes out on the way. OUR: you pay every charge up front, so the money arrives in full apart from any Indian bank fee. BEN: you pay nothing on top; every charge comes out of the money on the way.`

- [ ] **Step 1: Write the failing e2e tests** in `e2e/calculator.spec.ts`.
  Take expected figures from `/api/compare`, the same way the existing tests
  do.
  - `the charge option defaults to SHA and the page shows today's figures`:
    the select's value is `SHA` and the Deutsche Bank default figure is
    unchanged.
  - `OUR re-ranks with the charges paid up front`: choose OUR for a bank that
    publishes it (from the Task 2 table) → the best route's figure equals
    `(P − receiverFee) × effective_rate`. Work out `P` in the test by calling
    the same `solveTransferAmount`, imported from `lib/domain/transferAmount`.
    The breakdown shows `charges paid by you` and `Paid up front`.
  - `BEN at a bank: the breakdown shows the fee deducted from the transfer`.
  - `the comparison line lists all three options for the selected route`:
    `SHA ₹`, `OUR ` and `BEN ` all appear, and the effective option is marked.
  - `an unavailable option is disabled, falls back to SHA, and comes back`
    (Review Focus 3):
    1. Choose an option on bank A, which offers it.
    2. Switch to bank B, which doesn't (from the Task 2 table): the fallback
       line is visible and the figures equal SHA.
    3. Switch back to A: the option is restored.

    If every bank offers every option, skip this test with
    `test.skip(true, "no bank lacks an option")` and say so in the ledger.
  - `Wise and Revolut hide the dropdown and keep their figures` (Review
    Focus 4): choose OUR, then Wise → there is no `Charges` select, and
    every bank shows `(1000 − 6.19) × benchmark.rate`. The grid's Wise row
    is unchanged.
  - `an amount below the charges shows "too small", never negative rupees`
    (Review Focus 1): type `5` → `too small to cover the charges` is visible
    and no text matches `/-₹|₹-/`.
  - The existing test for the words that must stay off the page still passes
    with OUR and BEN selected. Extend it to switch the option and re-check.

- [ ] **Step 2: Build and run, and see the new tests fail**

Run: `npm run test:e2e`
Expected: the new tests fail, because there's no `Charges` select yet. The
existing tests pass.

- [ ] **Step 3: Implement the page changes** described under Behaviour.

- [ ] **Step 4: Run every check**

Run: `npm run lint && npx tsc --noEmit && npx jest && npm run test:e2e`
Expected: everything passes, including the existing e2e tests, whose
figures are unchanged at the default SHA.

- [ ] **Step 5: Commit**: `Add the SHA/OUR/BEN charge option to the comparison`.
