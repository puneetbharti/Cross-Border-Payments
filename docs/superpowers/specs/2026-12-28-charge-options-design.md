# Charge options (SHA / OUR / BEN) for bank wires: design

Status: draft for approval · 28 Dec 2026 · builder-checked

## Why

Someone sending euros to India by bank wire has to pick who pays the
charges: SHA (shared), OUR (the sender pays everything) or BEN (the
recipient pays everything). RemitRank only models SHA today. Visitors should
be able to compare all three and see which option gets the most rupees to
India for the same money.

## Goals

- A page-wide charge option (SHA / OUR / BEN) for bank-wire senders. Every
  route re-ranks for the chosen option.
- The cost breakdown for the selected route shows all three options side by
  side, so a visitor can compare them without switching.
- Every OUR and BEN figure comes from that bank's own published price list,
  with its source URL and date, the same way SHA works now.

## Non-goals

- Wise and Revolut. They pay out in rupees themselves and aren't bank wires,
  so the charge option doesn't apply to them.
- Live or scraped European prices. These stay static price-list figures,
  re-checked when `source.asOf` gets old.
- Showing what the bank's transfer form will say in every case. Under OUR
  the form amount is lower than what the visitor typed; the page says so
  (see "Comparison basis") but doesn't try to mimic each bank's form.

## Anti-goals (a failure even if it works)

- Any number that isn't traceable to a published source, presented as if it
  were. If a bank doesn't publish an OUR or BEN price, or doesn't offer the
  option outside Europe, the page says "not offered by this bank" or "price
  not published". It never makes up a bank's price. The only estimate
  allowed is the existing, labelled €18.15 intermediary estimate (see
  "OUR where intermediary charges are billed afterwards").
- OUR looking better just because the visitor paid more. That's ruled out by
  the comparison basis below.
- Breaking the existing rules for the page: the words interbank, mid-market,
  frankfurter and ECB stay off it (an e2e test checks this).

## Comparison basis (decided: option A)

The amount the visitor types is **the total that leaves their account**.
Every option is ranked by **rupees received** for that same total.

For a total `T`, a sender bank `s`, a receiving bank `r` and the reference
rate `R`:

| | Paid on top by the sender | Deducted on the way | Transfer amount on the form |
|---|---|---|---|
| **SHA** | sender fee `s.sha(P)` | intermediary estimate (€18.15), `r`'s inward fee | `P` where `P + s.sha(P) = T` |
| **OUR** | sender fee `s.our(P)` + OUR surcharge `s.ourSurcharge(P)` | `r`'s inward fee (see below) | `P` where `P + s.our(P) + s.ourSurcharge(P) = T` |
| **BEN** | nothing | sender fee `s.ben(P)`, intermediary estimate, `r`'s inward fee | `P = T` |

After that, the receiving bank converts what arrives at its TT buying rate,
as it does today. Under OUR, no intermediary estimate is deducted, because
the surcharge replaces it.

- **Fees are charged on the transfer amount `P`, not on `T`.** Some fees are
  per mille of the amount, so `P` is found by solving the equation in the
  table. Fees only grow with `P`, so a bisection to the nearest cent works.
  Today SHA charges the fee on `T`. This change moves SHA to `P` too, so all
  three options are worked out the same way. Existing SHA figures shift by a
  few cents; tests are updated to match.
- **The Indian bank's inward fee still applies under OUR.** Many Indian banks
  take it even when the sender pays all charges, so the page charges it and
  says so in a note.
- **Under OUR, the page labels the form amount**, e.g. "transfer amount
  €961.85 + €38.15 charges paid by you".

## Data: per-bank prices (decided)

For each of the 9 European banks in `lib/sources/europeanBanks.ts`, read its
current price list again and record:

- **OUR:** the fee function and any OUR or correspondent surcharge, for an
  online EUR transfer to India.
- **BEN:** whether it's offered for transfers outside the EEA, and its fee
  function.
- The source URL and `asOf` date for each, in the same style as today's SHA
  comments, quoting the price-list section.

Each option is a fee function, `"not_offered"` or `"not_published"`.
*(Builder's call.)* Use `"not_offered"` only when the price list says so
explicitly, for example "BEN not possible for transfers outside the EEA".
Anything that couldn't be confirmed, such as an unreachable list, wording
that is ambiguous, or prices that vary by region or account, is
`"not_published"`, and the page says "price not published". The page never
claims a bank doesn't offer something unless the bank says so. Tests use short quoted figures from the price lists in comments
and fee-function tests, never whole documents, because the repo is public.

KBC's OUR "Correspondentkosten" (€18.15 for India) is already recorded. It
also remains the SHA and BEN intermediary estimate, as today.

**OUR where intermediary charges are billed afterwards (decided).** Many
price lists publish the bank's own OUR fee but say third-party charges are
billed later, without a figure ("zzgl. fremder Entgelte, die nachbelastet
werden"). For those banks:

- `ourSurcharge` is the same €18.15 `INTERMEDIARY_FEE_ESTIMATE` used for SHA
  and BEN.
- The breakdown labels it "estimate: billed to you afterwards; KBC's
  correspondent charge for India".
- Banks that publish their own up-front OUR surcharge, such as KBC, use that
  figure, labelled as published.

So the gap between OUR and SHA comes only from published prices, and OUR
never leaves out a cost the sender will be billed. An OUR price that the
list doesn't give at all is still `"not_published"`.

## Page

```
Sending from  [Deutsche Bank ▾]     Charges  [ SHA ▾ ]   (hidden for Wise/Revolut)
…ranking table, re-ranked for the chosen option…

Cost breakdown · Deutsche Bank → PNB · SHA
  … existing rows, adjusted for the option …
  Compare charge options for this route:
    SHA ₹95,536 · OUR ₹95,9xx · BEN not offered by this bank
```

- The default option is SHA, so the page looks the same as today until the
  visitor changes it.
- *(Builder's call.)* Whether an option is offered depends only on the
  sender, so the ranking table never mixes offered and not-offered rows. In
  the dropdown, options the current sender doesn't offer are greyed out and
  labelled "not offered by <bank>". If the visitor switches to a sender that
  doesn't offer the selected option, the page falls back to SHA and says so
  in one line.
- *(Builder's call.)* The "Every pairing" grid follows the chosen option too,
  so it never disagrees with the table above it. A sender row that doesn't
  offer the option shows "not offered" in its cells and sorts after the rows
  that have figures. Wise and Revolut rows are unaffected and keep their
  "converts to rupees itself" treatment. `sortPairingGrid` takes
  `number | null` cells.
- A short line in the footnotes explains SHA, OUR and BEN in plain words.
- The option is held in page state like the sender and amount. No server
  change: `/api/compare` stays the same, and the sender side is still worked
  out on the client.

## Approaches considered

- **Comparison basis.** A: the same total out of the account (chosen). B: the
  same transfer amount (rejected: two numbers change at once and OUR looks
  good simply because you paid more).
- **Prices.** Per-bank published prices (chosen). One generic rule for every
  bank (rejected: unsourced numbers, and wrong, because banks price OUR very
  differently).
- **Where the dropdown goes.** Page-wide, re-ranking everything, plus
  side-by-side figures in the breakdown (chosen). Only inside the breakdown
  (rejected: the ranking table and the breakdown would disagree).

## Left to the builder

- Exact component structure and wording of labels and notes, within the
  rules above.
- Whether the option lives in the URL. Nothing else does today, so keep it
  in page state unless that turns out awkward.
- The test split between `tests/domain`, `tests/sources` and e2e. It follows
  the existing pattern: domain tests for the arithmetic, source tests for each
  bank's fee functions, and e2e for the dropdown, re-ranking, the comparison
  line and "not offered".
