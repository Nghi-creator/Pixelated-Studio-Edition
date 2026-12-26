import type { CalibrationSlot, ResearchStatus } from "../companion/types";

type SlotRequest = { calibration: CalibrationSlot; condition: string; game: string };

// A browser that loses a start response may explicitly request the SAME slot
// again. Resume only an exact known live or saved worker from this desktop
// lifetime. Never create a second capture from a successful saved receipt, and
// let the existing on-disk guard handle unknown/previous-desktop slots.
export function createCalibrationAttemptIndex(status: (id: string) => ResearchStatus | undefined) {
  const entries = new Map<string, { game: string; id: string }>();
  const key = (request: SlotRequest) => JSON.stringify([
    request.calibration.batchId, request.calibration.sweep, request.condition,
  ]);

  return {
    remember(request: SlotRequest, id: string) {
      entries.set(key(request), { id, game: request.game });
    },
    resume(request: SlotRequest) {
      const previous = entries.get(key(request));
      if (!previous) return undefined;
      if (previous.game !== request.game) throw Error("Calibration slot belongs to another game");
      const current = status(previous.id)?.state;
      if (current === "running" || current === "saved") return previous.id;
      // Unknown (evicted) or rejected runs rely on the independent disk guard.
      entries.delete(key(request));
      return undefined;
    },
    forget(id: string) {
      for (const [slot, entry] of entries) {
        if (entry.id === id) entries.delete(slot);
      }
    },
  };
}
