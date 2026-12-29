// Says where the private memory of a running static executable is, in KiB: bun bench/memory/regions.ts <pid> <bun-profile>
//
// Above 4 GB, it guesses by the size of each mapping.

import { readFileSync } from "node:fs";
import { PRIVATE, SYSTEM_PAGE, constant, presence, proc, read } from "./process";

/** Each with the constant at which it ends. */
const LOW_REGIONS = Object.entries({
  "data of Bun": "LARGE_TABLES",
  "large tables": "IMAGE",
  "image": "CODE",
  "desk": "CARDS",
  "cards": "STATE",
  "state": "STACK_BOTTOM",
  "stack": "HEAP",
  "heap": "SHAPES",
  "shapes": "LOWER_END",
}).map(([name, end]) => ({ name, end: constant(end) }));
const [SHAPES, ROOM_OF_SHAPES, STEP] = [constant("SHAPES"), 8 << 20, 256 << 20];

const mappings = readFileSync(proc("smaps"), "utf8")
  .split(/^(?=[0-9a-f]+-)/m)
  .map(text => {
    const [, from, to, path] = /^(\w+)-(\w+) \S+ \S+ \S+ \S+ *(.*)/.exec(text)!;
    return {
      from: parseInt(from, 16),
      to: parseInt(to, 16),
      isOfFile: path[0] === "/",
      hasPrivatePages: !/^Anonymous: *0 /m.test(text),
    };
  });
function regionOf(address: number, { from, to, isOfFile }: (typeof mappings)[0]) {
  const name = LOW_REGIONS.find(({ end }) => address < end)?.name;
  if (name) return isOfFile && (name === "heap" || name === "shapes") ? name + " of the build" : name;
  return isOfFile
    ? "libraries"
    : to - from >= 2 ** 30
      ? "malloc"
      : to - from > 30 << 20
        ? "marks and scratch"
        : "other";
}
/** The mapping may be gone by now. */
function wordsOf(page: number) {
  try {
    return new Uint32Array(read(page, SYSTEM_PAGE).buffer);
  } catch {}
}

const rows: Record<string, { private: number; "only zeros": number }> = {};
const usedShapes = new Set<number>();
function count(page: number, region: string) {
  const [row, words] = [(rows[region] ??= { "private": 0, "only zeros": 0 }), wordsOf(page)];
  row.private += SYSTEM_PAGE / 1024;
  if (words?.every(word => !word)) row["only zeros"] += SYSTEM_PAGE / 1024;
  if (region === "heap")
    words?.forEach(
      (word, n) =>
        n % 4 < 2 && word >= SHAPES && word < SHAPES + ROOM_OF_SHAPES && word % 4 === 0 && usedShapes.add(word),
    );
}
for (const mapping of mappings)
  for (let at = mapping.from; mapping.hasPrivatePages && at < mapping.to; at += STEP)
    presence(at, Math.min(STEP, mapping.to - at)).forEach((kind, n) => {
      const page = at + n * SYSTEM_PAGE;
      if (kind === PRIVATE) count(page, regionOf(page, mapping));
    });
console.table(rows);
const status = readFileSync(proc("status"), "utf8").match(/^(RssAnon|VmPTE|Threads).*/gm)!;
console.log(
  ["Shapes that objects have: " + usedShapes.size, "mappings: " + mappings.length, ...status]
    .join(", ")
    .replace(/\s+/g, " "),
);
