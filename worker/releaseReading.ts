// Operator review of held readings (spec §9): list a bank's held readings,
// and accept one after looking at its stored document.

import type { Db } from "../lib/db/connection";
import { acceptHeld, unresolvedHeld, type HeldReading } from "../lib/db/heldReadings";

export function listHeld(db: Db, bankId: string): HeldReading[] {
  return unresolvedHeld(db, bankId);
}

export function releaseHeld(db: Db, bankId: string, id: number): void {
  if (!unresolvedHeld(db, bankId).some((h) => h.id === id)) {
    throw new Error(`${id} is not an unresolved held reading of ${bankId}`);
  }
  acceptHeld(db, [id], "accepted_operator");
}
