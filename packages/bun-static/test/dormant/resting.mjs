// Gets the heap of this thread to fall asleep.
import assert from "node:assert";
import { readFileSync } from "node:fs";

const wait = ms => new Promise(done => setTimeout(done, ms));
export const resident = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;

function inaccessible() {
  let bytes = 0;
  for (const [, from, to] of readFileSync("/proc/self/maps", "latin1").matchAll(/^(\w{8})-(\w{8}) ---p/gm))
    bytes += parseInt(to, 16) - parseInt(from, 16);
  return bytes / 2 ** 20;
}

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
