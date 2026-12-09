"use dough";
// DOUGH_FIRST names what tools/first-calls.ts has seen of an earlier build. What was called there is written first, so that its texts, kinds and variables lie together.
import { getenv } from "dough";
import { existsSync, readFileSync } from "node:fs";

function isNumbered(name: string): boolean {
  return name[0] === "f" && name[1] <= "9";
}

function numberOf(name: string): int {
  return parseInt(name.slice(1)) | 0;
}

function bare(name: string): string {
  let end: int = name.length;
  while (end > 0 && (name[end - 1] === "_" || name[end - 1] <= "9")) end--;
  return name.slice(name.indexOf("_") + 1, end);
}

function byName(names: string[]): Map<string, Gc<string[]>> {
  const all = new Map<string, Gc<string[]>>();
  for (const name of names) (all.get(bare(name)) ?? all.set(bare(name), []).get(bare(name))!).push(name);
  return all;
}

/** Of those with the same number, the shortest: the others are parts of that function. */
function wholes(names: string[]): Map<int, string> {
  const all = new Map<int, string>();
  for (const name of names) if (isNumbered(name) && name.length < (all.get(numberOf(name))?.length ?? Infinity)) all.set(numberOf(name), name);
  return all;
}

/** The names of the kinds that were allocated, or the hashes of the texts that were read */
export function firstUsed(what: string): string[] {
  const path = getenv("DOUGH_FIRST");
  return path !== undefined && existsSync(path + what) ? readFileSync(path + what, "utf8").split("\n") : [];
}

/** Those of `names` that are called the same but for numbers, and lie between the same two names that occur once */
export function firstCalled(names: string[]): string[] {
  const path = getenv("DOUGH_FIRST");
  if (path === undefined) return [];
  const whole = wholes(readFileSync(path + ".all", "utf8").split("\n")), there = byName([...whole.values()]), here = byName(names);
  const marks: [int, int][] = [[-1, -1], [2 ** 30, 2 ** 30]], found = new Set<string>();
  for (const [key, all] of there) if (all.length === 1 && here.get(key)?.length === 1) marks.push([numberOf(all[0]), numberOf(here.get(key)![0])]);
  marks.sort((a, b) => a[0] - b[0]);
  for (const called of readFileSync(path, "utf8").split("\n")) {
    const before = called.startsWith("__stencil") ? called.slice(0, called.indexOf("_", 2) + 1) : "", name = called.slice(before.length);
    const number = isNumbered(name) ? numberOf(name) : -1, own = whole.get(number);
    if (own === undefined) {
      found.add(called);
      continue;
    }
    let i = 0;
    for (let step = 1 << 20; step > 0; step >>= 1) if (i + step < marks.length && marks[i + step][0] <= number) i += step;
    const [a, low] = marks[i], [b, high] = marks[i + 1], end = low <= high && high - low <= b - a + 200 ? high : low + number - a + 20;
    here.get(bare(own))?.forEach(each => void (numberOf(each) >= low && numberOf(each) <= end && found.add(before + each + name.slice(own.length))));
  }
  return [...found];
}
