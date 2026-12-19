# Idea (parked): AI for finding and reading rate documents

Status: **parked** on 19 Dec 2026. Nothing has been built. Revisit when one of
the triggers at the end happens.

## The idea

Use a language model in the worker to help find, download and read the
documents RemitRank depends on: Indian banks' rate cards (PDF or web page)
and European banks' price lists.

## What we found when we looked at it

- The five banks that work today (HDFC, PNB, IOB, ICICI, Canara) are read
  correctly by the hand-written parsers in `lib/sources/indianBanks.ts`.
  Every value was checked against the original documents on 14 Dec 2026.
- The three banks with no rate (SBI, IndusInd, Bank of Baroda) fail because
  the banks block automated access (a non-PDF response, HTTP 406, an
  unreachable robots.txt). AI cannot fix that, and we will not try to get
  around a bank's block. The fix for those is manual import (plan 5).
- The wrong figures seen on 19 Dec, compared with Wise's own comparison, came
  from the cost model (how Wise was modelled, and the missing
  intermediary-bank charge), not from reading documents. AI would not have
  caught or fixed them.

So AI is not needed for accuracy today. It is worth having for upkeep and growth.

## Where it would help

1. **Fallback reader.** When a bank's parser fails (a layout change), ask a
   model to read the EUR TT buying rate, the USD rate and the printed date
   from the stored document, as structured output.
2. **Finding a moved document.** When a bank's rate-card link stops working,
   a model reads the bank's own allowed page and suggests the new link.
3. **Adding new Indian banks** without writing a parser for each one.
4. **European price lists.** Read a new price list and flag a changed fee for
   a person to approve. Today these figures are static and checked by hand
   (`lib/sources/europeanBanks.ts`, `source.asOf`).

## Rules it must keep

- The model only suggests. Every value still goes through the existing checks:
  allow-listed hosts, HTTPS, robots.txt, file type, identity marker,
  fingerprint, the 95–101% sanity range, the markup-change limit and held
  readings.
- The model never picks a host outside the allow list and never fetches
  anything itself. The worker does every download.
- Document text is data, not instructions to the model.
- Never use it to get around a bank's block, a captcha or robots.txt.
- Record which values came from the model (provenance), so they can be told
  apart from parser readings.

## Model options (prices as of Dec 2026)

About 10 documents a day, read only when a document's fingerprint changes,
at about 5–15k tokens each:

| Option | Price per million tokens (input / output) | About per month |
|---|---|---|
| Claude Opus 5.5 (`claude-opus-5-5`) | $4 / $20 | ~$10–15 |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | $0.10 / $0.50 | under $1 |
| Open model on our own server (e.g. via Ollama) | free per call | needs RAM/GPU on the host; weaker on tables in scanned or image-based PDFs such as PNB's |

The Node SDK is `@anthropic-ai/sdk`. Use structured output for the rate,
USD rate and date.

## When to pick this up again

- A bank's parser breaks because its layout changed.
- We add more Indian banks.
- European price lists change faster than we can check them by hand.
