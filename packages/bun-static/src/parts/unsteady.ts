// Finds the declarations that have differed in a recorded run in another version of the program. One too many only costs speed.

import { lastUpTo } from "../origins";
import { chunks, fileStartingAt, withoutDigits } from "./chunks";

/** A variable or a step of the program. */
export type Declaration = { name: string; position: number; address: number };
/** A file and a name, both without digits, and how many names in that file are the same without those. */
export type Whereabouts = [file: string, stem: string, count: number];

function byFile(all: Declaration[], source: string) {
  const starts = chunks.cuts.filter(start => !start || fileStartingAt(source, start));
  const files = Array.from(starts, start => withoutDigits(fileStartingAt(source, start) || ""));
  return Map.groupBy(all, d => files[lastUpTo(starts, d.position)]);
}
const withStem = (all: Declaration[], stem: string) => all.filter(d => withoutDigits(d.name) === stem);
const countNames = (all: Declaration[]) => new Set(all.map(d => d.name)).size;

export function whereaboutsOf(names: string[], all: Declaration[], source: string) {
  const [wanted, found] = [new Set(names), [] as Whereabouts[]];
  for (const [file, own] of byFile(all, source))
    for (const stem of new Set(own.filter(d => wanted.has(d.name)).map(d => withoutDigits(d.name))))
      found.push([file, stem, countNames(withStem(own, stem))]);
  return found.sort();
}

export function findUnsteady(names: string[], saved: Whereabouts[], all: Declaration[], source: string) {
  const [wanted, files] = [new Set(names), byFile(all, source)];
  const found = saved.flatMap(([file, stem, count]) => {
    const own = files.get(file) ?? [];
    const namesakes = withStem(own, stem);
    // If one is missing, it may have been renamed or moved.
    return countNames(namesakes) >= count ? namesakes : own.concat(withStem(all, stem));
  });
  return found.concat(all.filter(d => wanted.has(d.name)));
}
