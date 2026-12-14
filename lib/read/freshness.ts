// When the website may still show a figure (spec §10). Bank rates expire
// after 2 India working days; the ECB rate only warns when a newer one
// should already have been published.

import { addDays, isEcbWorkingDay, isIndiaWorkingDay, localParts, zonedTimeToUtcMs } from "../domain/calendar";

export const MAX_INDIA_WORKING_DAYS = 2;
const ECB_PUBLISH_TIME = "16:00";
const ECB_GRACE_MS = 2 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function indiaToday(nowMs: number): string {
  return localParts(nowMs, "Asia/Kolkata").date;
}

// India working days d with rateDay < d ≤ today.
export function indiaWorkingDaysAfter(rateDay: string, today: string): number {
  let n = 0;
  for (let d = addDays(rateDay, 1); d <= today; d = addDays(d, 1)) if (isIndiaWorkingDay(d)) n++;
  return n;
}

export function isRateFresh(rateDay: string, nowMs: number): boolean {
  return indiaWorkingDaysAfter(rateDay, indiaToday(nowMs)) <= MAX_INDIA_WORKING_DAYS;
}

export function shortDate(day: string): string {
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

// The newest ECB working day whose 16:00 (Berlin) publication is more than
// 2 hours past.
export function latestExpectedEcbDate(nowMs: number): string {
  let d = localParts(nowMs, "Europe/Berlin").date;
  for (;;) {
    if (isEcbWorkingDay(d) && zonedTimeToUtcMs(d, ECB_PUBLISH_TIME, "Europe/Berlin") + ECB_GRACE_MS <= nowMs) return d;
    d = addDays(d, -1);
  }
}

export function ecbOverdue(latestStoredDate: string, nowMs: number): boolean {
  return latestStoredDate < latestExpectedEcbDate(nowMs);
}
