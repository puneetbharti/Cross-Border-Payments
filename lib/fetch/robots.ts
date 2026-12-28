// robots.txt, following RFC 9309: the rules a site publishes for automated
// tools. We honour them; a source they forbid needs a manual import instead.

import type { FetchFn } from "./secureFetch";
import { SourceFetchError } from "./errors";
import { secureFetch } from "./secureFetch";

export interface RobotsRules {
  rules: { allow: boolean; pattern: string }[];
}

interface Group {
  agents: string[];
  rules: { allow: boolean; pattern: string }[];
}

export function parseRobots(body: string, productToken: string): RobotsRules {
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;

  for (const raw of body.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const line = raw.split("#")[0].trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "user-agent") {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      // An empty Disallow means "nothing disallowed": no rule.
      if (value !== "") current.rules.push({ allow: key === "allow", pattern: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }

  const token = productToken.toLowerCase();
  const named = groups.filter((g) => g.agents.includes(token));
  const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes("*"));
  return { rules: chosen.flatMap((g) => g.rules) };
}

function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${regex}${anchored ? "$" : ""}`).test(path);
}

// Longest matching pattern wins; Allow wins a tie; no match means allowed.
export function isPathAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of rules.rules) {
    if (!patternMatches(rule.pattern, pathAndQuery)) continue;
    const length = rule.pattern.length;
    if (!best || length > best.length || (length === best.length && rule.allow)) {
      best = { allow: rule.allow, length };
    }
  }
  return best ? best.allow : true;
}

export type RobotsVerdict = "allowed" | "disallowed" | "unreachable";

export interface RobotsCache {
  get(host: string, nowMs: number): RobotsRules | "allow_all" | undefined;
  set(host: string, value: RobotsRules | "allow_all", nowMs: number): void;
}

const DAY_MS = 24 * 3600_000;

export function createRobotsCache(ttlMs: number = DAY_MS): RobotsCache {
  const entries = new Map<string, { value: RobotsRules | "allow_all"; at: number }>();
  return {
    get(host, nowMs) {
      const e = entries.get(host);
      return e && nowMs - e.at <= ttlMs ? e.value : undefined;
    },
    set(host, value, nowMs) {
      entries.set(host, { value, at: nowMs });
    },
  };
}

const ROBOTS_MAX_BYTES = 500 * 1024; // RFC 9309's minimum parsing limit
const ROBOTS_TIMEOUT_MS = 8000;

export async function checkRobots(
  url: string,
  deps: {
    allowedHosts: readonly string[];
    userAgent: string;
    cache: RobotsCache;
    nowMs: () => number;
    fetchFn?: FetchFn;
    // How long to wait for robots.txt; slow sites set their own (fetchTimeoutMs).
    timeoutMs?: number;
  }
): Promise<RobotsVerdict> {
  const target = new URL(url);
  const host = target.hostname.toLowerCase();
  let entry = deps.cache.get(host, deps.nowMs());

  if (entry === undefined) {
    try {
      const res = await secureFetch(`https://${host}/robots.txt`, {
        allowedHosts: deps.allowedHosts,
        maxBytes: ROBOTS_MAX_BYTES,
        timeoutMs: deps.timeoutMs ?? ROBOTS_TIMEOUT_MS,
        userAgent: deps.userAgent,
        fetchFn: deps.fetchFn,
      });
      const productToken = deps.userAgent.split("/")[0];
      entry = parseRobots(new TextDecoder().decode(res.bytes), productToken);
    } catch (err) {
      // RFC 9309: a 4xx means no restrictions — except 429, which is the
      // site asking us to slow down, so it's treated like a 5xx. Anything
      // else means we can't know yet: assume disallowed, don't cache it.
      const status = err instanceof SourceFetchError && err.kind === "http_status" ? err.httpStatus! : 0;
      if (status >= 400 && status < 500 && status !== 429) {
        entry = "allow_all";
      } else {
        return "unreachable";
      }
    }
    deps.cache.set(host, entry, deps.nowMs());
  }

  if (entry === "allow_all") return "allowed";
  return isPathAllowed(entry, target.pathname + target.search) ? "allowed" : "disallowed";
}
