// Says which pages of its file a running static executable has written to, in KiB: bun bench/memory/written.ts <pid> <bun-profile> [directory of --keep]
//
// Of the private pages, "equal" are still as in the file. "lines" and "words" are the parts of 64 and of 8 bytes that differ.

import { openSync, readFileSync } from "node:fs";
import { PRIVATE, SHARED, SYSTEM_PAGE, constant, presence, proc, read } from "./process";

type Parts = [start: number, name: string][];
const REGIONS: Parts = ["IMAGE", "WIDE_UNITS", "CODE", "CARDS", "STATE", "STACK_BOTTOM", "HEAP", "SHAPES"].map(name => [
  constant(name),
  name.toLowerCase(),
]);
const kept = process.argv[4];
const sections: Parts = [[0, kept ? "prelude" : "all"]];
for (const [, start, name] of kept ? readFileSync(kept + "/data.map", "utf8").matchAll(/^(\d+)\s+(\S+)/gm) : [])
  sections.push([+start, name]);
const nameIn = (parts: Parts, address: number) => parts.findLast(([start]) => start <= address)![1];

const executable = openSync(proc("exe"), "r");
const rows: Record<string, Record<string, number>> = {};
function count(page: number, kind: number, offset: number) {
  const sizes = {
    size: SYSTEM_PAGE,
    clean: kind === SHARED ? SYSTEM_PAGE : 0,
    private: 0,
    equal: 0,
    lines: 0,
    words: 0,
  };
  if (kind === PRIVATE) {
    const [now, before] = [read(page, SYSTEM_PAGE), read(offset, SYSTEM_PAGE, executable)];
    const differs = (at: number, size: number) =>
      at % size === 0 && now.compare(before, at, at + size, at, at + size) ? size : 0;
    for (let at = 0; at < SYSTEM_PAGE; at += 8) ((sizes.lines += differs(at, 64)), (sizes.words += differs(at, 8)));
    [sizes.private, sizes.equal] = [SYSTEM_PAGE, sizes.words ? 0 : SYSTEM_PAGE];
  }
  const region = nameIn(REGIONS, page);
  for (const name of region === "image" ? [region, "image: " + nameIn(sections, page)] : [region])
    for (const [column, size] of Object.entries(sizes))
      (rows[name] ??= {})[column] = (rows[name][column] ?? 0) + size / 1024;
}
for (const fields of readFileSync(proc("maps"), "utf8").matchAll(/^(\w+)-(\w+) \S+ (\w+) \S+ [1-9]/gm)) {
  const [from, to, offset] = fields.slice(1).map(digits => parseInt(digits, 16));
  if (from >= constant("IMAGE") && from < constant("LOWER_END"))
    presence(from, to - from).forEach((kind, n) => count(from + n * SYSTEM_PAGE, kind, offset + n * SYSTEM_PAGE));
}
for (const [name, row] of Object.entries(rows)) {
  for (const column in row) row[column] = Math.round(row[column]);
  if (row.private < 8 && row.size < 512) delete rows[name];
}
console.table(rows);
