import { connection } from "next/server";
import { computeQuoteCost, formatDisplayAmount } from "@/lib/domain/costEngine";
import { loadComparison } from "@/lib/read/comparison";
import { sharedReader } from "@/lib/read/reader";

const COLLECTING = {
  error: "collecting",
  message: "Rates are being collected. Please check back in a few minutes.",
};

// GET /api/compare?amount=1000 — reads only what the worker stored; never
// downloads.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const amountParam = url.searchParams.get("amount");
  const amount = amountParam !== null ? parseFloat(amountParam) : 1000;

  if (!Number.isFinite(amount) || amount <= 0) {
    return Response.json({ error: "amount must be a positive number" }, { status: 400 });
  }

  await connection(); // the database is read per request, never at build time
  const comparison = sharedReader().read((db) => loadComparison(db, Date.now()));
  if (comparison.state === "collecting") return Response.json(COLLECTING, { status: 503 });
  const { benchmark, quotes, unavailable } = comparison;

  const costed = quotes.map((quote) => ({ quote, cost: computeQuoteCost(quote, benchmark.rate, amount) }));
  costed.sort((a, b) => (b.cost.amount_received ?? -Infinity) - (a.cost.amount_received ?? -Infinity));

  const results = costed.map(({ quote, cost }) => ({
    provider_id: quote.provider_id,
    provenance: quote.provenance,
    published_at: quote.published_at ?? null,
    // false when the bank doesn't publish an inward fee: the cost then
    // excludes it, and the UI must say so rather than show a confirmed €0.
    fee_stated: quote.flat_fee !== null,
    fetched_at: quote.fetched_at,
    excluded_reason: cost.excluded_reason,
    amount_received: cost.amount_received !== null ? formatDisplayAmount(cost.amount_received) : null,
    effective_rate: cost.effective_rate,
    fee_from_currency: cost.fee_from_currency !== null ? formatDisplayAmount(cost.fee_from_currency) : null,
    rate_markup_to_currency:
      cost.rate_markup_to_currency !== null ? formatDisplayAmount(cost.rate_markup_to_currency) : null,
  }));

  return Response.json({ benchmark, amount, results, unavailable });
}
