// The worker's timetable (spec §7). Times are local wall-clock times in the
// source's own time zone, on that source's working days.

import { isEcbWorkingDay, isIndiaWorkingDay } from "../lib/domain/calendar";

export interface ScheduleEntry {
  sourceId: string;
  timeZone: string;
  days: (date: string) => boolean;
  times: readonly string[];
}

export const INDIAN_TIMES = ["09:45", "11:30", "14:00", "16:45"] as const;
export const ECB_TIME = "16:30";

export function buildSchedule(indianBankIds: readonly string[]): ScheduleEntry[] {
  return [
    ...indianBankIds.map((sourceId) => ({
      sourceId,
      timeZone: "Asia/Kolkata",
      days: isIndiaWorkingDay,
      times: INDIAN_TIMES,
    })),
    { sourceId: "ecb", timeZone: "Europe/Berlin", days: isEcbWorkingDay, times: [ECB_TIME] },
  ];
}
