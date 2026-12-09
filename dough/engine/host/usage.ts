"use dough";
// What scripts are told about the heap. The tables of the engine are not in it.
import { heapInBuffers, heapInUse, heapLeft, heapLeftBeyond, noteEndOfHeap, roundOfCollector, whenResumed } from "dough";
import { isForAll } from "../index.ts";

/** Of the host's own image */
const COUNTED = 1 << 20;
const LEAST = 1 << 17;
let own: int = -1;
let firstRound: int = -1;
const RECENT = 50;
let collectedAt: number = -RECENT;

whenResumed(() => {
  if (!isForAll) return;
  own = Math.max(heapInUse() - COUNTED, own);
  firstRound = roundOfCollector();
  noteEndOfHeap();
});

export function beginCounting(): void {
  if (own < 0) own = heapInUse();
}

/** Right after a collection. Some of the image is let go of, and what takes its place is new. */
export function countAnew(wasThorough: boolean = true): void {
  if (wasThorough) collectedAt = performance.now();
  const added = firstRound < 0 ? -1 : heapLeftBeyond();
  if (added >= 0) own = Math.min(own, Math.max(heapLeft() - added - COUNTED, 0));
}

export const wasJustCollected = (): boolean => performance.now() - collectedAt < RECENT;

function withoutOwn(bytes: int): int {
  own = Math.min(own, Math.max(bytes - LEAST, 0));
  return Math.max(bytes - own, 1);
}

export const bytesInUse = (): int => withoutOwn(heapInUse());
/** 0 before the first collection */
export const bytesLeft = (): int => (heapLeft() === 0 || roundOfCollector() === firstRound ? 0 : withoutOwn(heapLeft()));
export const bytesInBuffers = (): int => Math.min(heapInBuffers(), bytesInUse());
