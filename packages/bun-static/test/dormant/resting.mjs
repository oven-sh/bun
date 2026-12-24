// Gets the heap of this thread to fall asleep.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { inaccessible } from "./inaccessible.mjs";

const wait = ms => new Promise(done => setTimeout(done, ms));
export const resident = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;

let rows, atFirst;
export const row = n => ({ id: n, name: "row " + n, tags: [n % 7, "tag"], place: { line: n % 80 } });
/** In megabytes. */
export const asleep = () => inaccessible() - atFirst;

export function check(list = rows) {
  assert(list.length === 150_000);
  list.forEach((it, n) => assert(JSON.stringify(it) === JSON.stringify(row(n))));
}

export function work() {
  atFirst ??= inaccessible();
  rows = Array.from({ length: 150_000 }, (_, n) => row(n));
  for (const end = performance.now() + 500; performance.now() < end;);
}

export async function sleep() {
  work();
  while (asleep() < 15) await wait(100);
  for (const before = resident(); resident() > before - 0.6 * asleep();) await wait(100);
  return (await wait(500), rows);
}
