// `r.f & 4`, then `r.f & 8`: the loop converts the field to an int32 once for both operators, whatever the field holds.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, string> = {
  "flags.mjs": `const rows = JSON.parse('[{"f":4},{"f":12},{"f":0},{},{"f":null},{"f":true},{"f":1.5},{"f":-0.5},{"f":4294967308},{"f":-2147483649},{"f":1e21},{"f":"12"},{"f":"x"},{"f":[4]},{"f":{}}]');
rows.push({ f: undefined }, { f: NaN }, { f: -Infinity }, { f: { valueOf() { calls++; return 8 } } });
let calls = 0;
function count(rows) {
  let four = 0, eight = 0, shifted = 0;
  for (const r of rows) {
    if ((r.f & 4) !== 0) four++;
    else if ((r.f & 8) !== 0) eight++;
    shifted = (shifted + (r.f >>> 1) + (r.f << 2)) | 0;
  }
  return [four, eight, shifted].join();
}
for (let i = 0; i < 5; i++) console.log(count(rows), calls);`,
  "walk-up.mjs": `class Node { constructor(tag, parent) { this.tag = tag; this.flags = 0; this.parent = parent } }
globalThis.seen = [];
let top = null;
for (let i = 0; i < 30; i++) { top = new Node(i % 5, top); seen.push(top) }
function walk(node) {
  let inside = false, n = 0;
  for (let at = node; at !== null; at = at.parent) {
    if (!inside) {
      if ((at.flags & 524288) !== 0) inside = true;
      else if ((at.flags & 262144) !== 0) break;
    }
    if (at.tag === 3) n++;
  }
  node.flags |= 262144;
  return n + "," + inside;
}
console.log(walk(top), walk(top.parent), top.flags);
seen[10].flags = 524288 + 0.5;
seen[20].flags = undefined;
top.flags = "0";
console.log(walk(top), walk(seen[25]), walk(seen[20]), top.flags, seen[20].flags);`,
  "errors.mjs": `const rows = [{ f: 1 }, { f: 2 }, { f: { valueOf() { throw new RangeError("seen") } } }, { f: Symbol("s") }, { f: 5n }];
for (let from = 0; from < rows.length; from++) {
  let n = 0;
  try { for (let i = from; i < rows.length; i++) { const r = rows[i]; if (r.f & 1) n++; else if (r.f & 2) n += 10; } } catch (e) { console.log(from, n, e.name) }
}`,
};

for (const [name, text] of Object.entries(programs)) {
  test(`a field that several bit operators of a loop take: ${name}`, async () => {
    using dir = tempDir("aot-bits-of-a-field", { [name]: text });
    const cwd = String(dir);
    const plain = await run([bunExe(), name], cwd, bunEnv);
    expect(plain.exitCode).toBe(0);
    const executable = join(cwd, "program");
    expect(
      (await run([bunExe(), "build", "--compile", "--aot", name, "--outfile", executable], cwd, bunEnv)).exitCode,
    ).toBe(0);
    const compiled = await run([executable], cwd, bunEnv);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  }, 120_000);
}
