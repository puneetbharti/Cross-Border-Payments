// Runs once when the Next.js server starts.
export async function register() {
  // The collector uses SQLite and Node APIs: Node.js runtime only.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startRateCollector } = await import("./lib/rateCollector");
    startRateCollector();
  }
}
