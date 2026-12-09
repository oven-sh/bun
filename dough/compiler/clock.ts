"use dough";
import { getenv } from "dough";

const isOn = getenv("DOUGH_TIMES") !== undefined;
const spent = new Map<string, number>();
let last: number = 0;

/** The time since the last call has gone into that. */
export function lap(name: string): void {
  if (!isOn) return;
  const now = performance.now();
  spent.set(name, (spent.get(name) ?? 0) + now - last);
  last = now;
}

export function resetLaps(): void {
  spent.clear();
  last = performance.now();
}

export function tellLaps(): void {
  if (isOn) console.error([...spent].map(([name, time]) => name + ": " + time.toFixed(0) + " ms").join(", "));
}
