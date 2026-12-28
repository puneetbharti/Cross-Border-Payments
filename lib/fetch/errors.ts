// Why a download was rejected. Every failure in lib/fetch is a
// SourceFetchError with one of these kinds, so callers (and later the
// worker's download log) can tell "the bank blocked us" from "the file
// failed a check" from "try again later".

export type FetchErrorKind =
  | "host_not_allowed"
  | "insecure_scheme"
  | "too_many_redirects"
  | "too_large"
  | "http_status"
  | "timeout"
  | "network"
  | "robots_disallowed"
  | "robots_unreachable"
  | "wrong_file_type"
  | "identity_missing";

export class SourceFetchError extends Error {
  constructor(
    readonly kind: FetchErrorKind,
    detail: string,
    readonly httpStatus?: number
  ) {
    super(`${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ""}: ${detail}`);
    this.name = "SourceFetchError";
  }
}

// Outcome names from the design's download log (spec §11, download_runs.outcome).
export type FetchOutcome = "http_error" | "timeout" | "blocked" | "blocked_robots" | "verify_failed";

const BLOCKING_STATUSES = new Set([401, 403, 404, 451]);

export function outcomeFor(err: SourceFetchError): FetchOutcome {
  switch (err.kind) {
    case "http_status":
      return err.httpStatus !== undefined && BLOCKING_STATUSES.has(err.httpStatus) ? "blocked" : "http_error";
    case "network":
      return "http_error";
    case "timeout":
      return "timeout";
    case "robots_disallowed":
      return "blocked_robots";
    // robots.txt didn't answer in time, the connection failed, or the server
    // errored: we can't know the rules yet, so nothing is downloaded, but the
    // site hasn't refused us. A failed request to retry, not a block.
    case "robots_unreachable":
      return "http_error";
    default:
      return "verify_failed";
  }
}

// Worth trying again soon: the failure may be temporary. Blocks and failed
// checks are not: they wait for the next scheduled run.
export function isRetryable(err: SourceFetchError): boolean {
  if (err.kind === "timeout" || err.kind === "network" || err.kind === "robots_unreachable") return true;
  if (err.kind === "http_status" && err.httpStatus !== undefined) {
    return err.httpStatus === 429 || err.httpStatus >= 500;
  }
  return false;
}
