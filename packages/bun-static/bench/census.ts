// Prints the rows of a census as JSON lines: bun bench/census.ts <directory> <counts>
//
// Build with BUN_STATIC_CENSUS=<directory>, which has to be empty. A run with BUN_STATIC_CENSUS=<prefix> writes its counts to that and its pid.
// The first line has the totals. "makers" has, by the address of the code that allocated: cells, bytes, live bytes, dropped cells and dropped bytes.

import { readFileSync } from "node:fs";

const [directory, counts] = process.argv.slice(2);
/** As in census.h. */
const [ROWS, TOTALS, ROW] = [1 << 20, 8, 10];
const buffer = await Bun.file(counts).arrayBuffer();
const [words, doubles] = [new Uint32Array(buffer), new Float64Array(buffer)];
const sites = new Map<number, any>([[0, { op: "outside", runs: 0, makers: {} }]]);
for (let at = TOTALS; at < TOTALS + 2 * ROWS; at += 2)
  if (words[at]) sites.set(words[at], { runs: words[at + 1], makers: {} });
for (let at = TOTALS + 2 * ROWS; at < words.length; at += ROW) {
  if (!words[at + 2]) continue;
  const [bytes, ...dropped] = doubles.subarray(at / 2 + 2, at / 2 + 5);
  sites.get(words[at]).makers[words[at + 1]] = [words[at + 2], bytes, words[at + 3], ...dropped];
}
/** By the operation and its callees, the number of sites in the whole program. */
const emitted = new Map<string, number>();
for (const file of new Bun.Glob("census*.tsv").scanSync({ cwd: directory, absolute: true }))
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [id, op, callees, start, end, fn, ...instruction] = line.split("\t");
    if (op) emitted.set(`${op} ${callees}`, (emitted.get(`${op} ${callees}`) ?? 0) + 1);
    if (+id && sites.has(+id))
      Object.assign(sites.get(+id), {
        op,
        callees,
        start: +start,
        end: +end,
        fn,
        instruction: instruction.map(Number),
      });
  }
const [live, prebuilt, objects, headers] = doubles;
const totals = { live, prebuilt, objects, headers, emitted: Object.fromEntries(emitted) };
await Bun.write(Bun.stdout, [totals, ...sites.values()].map(row => JSON.stringify(row) + "\n").join(""));
