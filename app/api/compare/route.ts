import { loadRates } from "@/lib/rateService";
import { computeQuoteCost, formatDisplayAmount } from "@/lib/costEngine";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const amountParam = url.searchParams.get("amount");
  const amount = amountParam !== null ? parseFloat(amountParam) : 1000;

  if (!Number.isFinite(amount) || amount <= 0) {
    return Response.json({ error: "amount must be a positive number" }, { status: 400 });
  }

  let rates;
  try {
    rates = await loadRates();
  } catch {
    return Response.json({ error: "benchmark rate unavailable" }, { status: 503 });
  }
  const { benchmark, quotes, failures } = rates;

  const costed = quotes.map(({ quote, stale }) => ({
    quote,
    stale,
    cost: computeQuoteCost(quote, benchmark.rate, amount),
  }));
  costed.sort((a, b) => (b.cost.amount_received ?? -Infinity) - (a.cost.amount_received ?? -Infinity));

  const results = costed.map(({ quote, stale, cost }) => ({
    provider_id: quote.provider_id,
    provenance: quote.provenance,
    // `?? null`: quotes cached in SQLite before published_at existed don't
    // carry the field — report "unknown" rather than omit it.
    published_at: quote.published_at ?? null,
    // false when the bank doesn't publish an inward fee: the cost then
    // excludes it, and the UI must say so rather than show a confirmed €0.
    fee_stated: quote.flat_fee !== null,
    fetched_at: quote.fetched_at,
    stale,
    excluded_reason: cost.excluded_reason,
    amount_received: cost.amount_received !== null ? formatDisplayAmount(cost.amount_received) : null,
    effective_rate: cost.effective_rate,
    fee_from_currency: cost.fee_from_currency !== null ? formatDisplayAmount(cost.fee_from_currency) : null,
    rate_markup_to_currency:
      cost.rate_markup_to_currency !== null ? formatDisplayAmount(cost.rate_markup_to_currency) : null,
  }));

  return Response.json({
    benchmark: { rate: benchmark.rate, asOf: benchmark.asOf, stale: benchmark.stale },
    amount,
    results,
    failures,
  });
}
