// More pairs of a source and flags than stay compiled, of which the program keeps none.
import { readFileSync } from "node:fs";

const anonymous = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const word = n => "|w" + (Math.imul(n + process.argv.length, 2654435761) >>> 0).toString(16);
const source = k => "x" + Array.from({ length: 220 }, (_, n) => word(220 * k + n)).join("");
const sources = Array.from({ length: 250 }, (_, k) => source(k));
const sizes = [];
for (let round = 0; round < 3; round++) {
  for (const flags of ["", "g", "m", "s", "gm", "gs", "ms", "gms"])
    for (const source of sources) if (!new RegExp(source, flags).test("ax")) throw new Error("no match");
  sizes.push(anonymous());
}
console.log(sizes[2] / sizes[0]);
