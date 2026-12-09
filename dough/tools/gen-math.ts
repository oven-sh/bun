// usage: bun tools/gen-math.ts   writes lib/math-data.ts
import { writeFileSync } from "node:fs";
import { Reals } from "./big-math.ts";

const R = new Reals(1500n);
let text = "// Written by tools/gen-math.ts.\n\n";

function table(name: string, comment: string, type: string, items: (number | string)[]): void {
  text += "\n/** " + comment + " */\nexport function $" + name + "(): " + type + ' {\n  "use cold";\n  return new ' + type + "([";
  let line = "";
  for (const item of items.map(String)) {
    if (line.length + item.length > 134) {
      text += "\n   " + line;
      line = "";
    }
    line += " " + item + ",";
  }
  text += "\n   " + line + "\n  ]);\n}\n";
}

/** Parts with so many bits each, whose sum is `x`. */
function parts(x: bigint, ...digits: number[]): number[] {
  return digits.map(d => {
    const part = R.toNumber(x, d);
    x -= R.of(part);
    return part;
  });
}

function constant(name: string, x: bigint, ...digits: number[]): void {
  parts(x, ...digits).forEach((p, i) => (text += "export const $" + name + (digits.length > 1 ? "_" + (i + 1) : "") + " = " + p + ";\n"));
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

constant("LN2", R.ln2, 42, 53);
constant("LN2_BY_128", R.ln2 / 128n, 35, 53);
constant("INVERSE_LN2", R.div(R.one, R.ln2), 53, 53);
constant("INVERSE_LN10", R.div(R.one, R.log(10n * R.one)), 53, 53);
constant("PI", R.pi, 53, 53);
constant("STEP", R.pi / 128n, 53, 53);
constant("CBRT_2", R.cbrt(2n * R.one), 53);
constant("CBRT_4", R.cbrt(4n * R.one), 53);
constant("SHORT_STEP", R.pi / 128n, 33, 33, 33, 53);
constant("INVERSE_STEP", R.div(128n * R.one, R.pi), 53);

const exps = range(128).flatMap(i => {
  const x = R.exp((R.ln2 * BigInt(i)) / 128n);
  const high = R.toNumber(x);
  return [high, R.toNumber(R.div(x - R.of(high), R.of(high)))];
});
table("makeExps", "`2 ** (i / 128)`, and what that lacks relative to its size.", "Float64Array", exps);

const logs = range(128).flatMap(i => {
  const middle = i < 79 ? 0.6875 + (i + 1) / 256 : 1 + (i - 79) / 128;
  const inverse = i < 79 ? Math.round(128 / middle) / 128 : Math.round(256 / middle) / 256;
  const log = -R.log(R.of(inverse));
  const high = ((log + (R.one >> 43n)) >> (R.bits - 42n)) << (R.bits - 42n);
  return [inverse, R.toNumber(high), R.toNumber(log - high)];
});
const LOGS = "For 128 intervals from 0.689453125 on: about the inverse of the middle, so short that a double holds the product less one, and minus its logarithm in two parts.";
table("makeLogs", LOGS, "Float64Array", logs);

const sines = range(65).flatMap(i => (i === 64 ? [1, 0] : parts(R.sin((R.pi * BigInt(i)) / 128n), 26, 53)));
table("makeSines", "`sin(i * PI / 128)` in 26 bits, and the rest.", "Float64Array", sines);

const angles = range(13 * 16).flatMap(i => parts(R.atan(R.of((1 + (2 * (i & 15) + 1) / 32) * 2 ** ((i >> 4) - 6))), 53, 53));
table("makeAngles", "`atan` of the middle of each sixteenth of the powers of two from 1 / 64 on, in two parts.", "Float64Array", angles);

const around0: bigint[] = [];
for (let n = 0n, c = R.one; n < 200n; n++, c = (c * (2n * n - 1n)) / (2n * n)) around0.push(c / (2n * n + 1n));
const arcs = range(33).flatMap(i => {
  const c = around0.slice();
  for (let k = 0; k < 8; k++) for (let n = c.length - 2; n >= k; n--) c[n] += (c[n + 1] * BigInt(i)) / 128n;
  return [...parts(c[0], 26, 53), ...c.slice(1, 8).map(x => R.toNumber(x))];
});
const ARCS = "The Taylor series of `asin(sqrt(z)) / sqrt(z)` around `i / 128`: the first term in 26 bits and the rest, then seven more.";
table("makeArcs", ARCS, "Float64Array", arcs);

const twoByPi = R.div(2n * R.one, R.pi);
const words = range(21).map(i => "0x" + BigInt.asUintN(64, twoByPi >> (R.bits - 64n * BigInt(i))).toString(16) + "n");
table("makeTwoByPi", "The bits of `2 / PI`, after 64 zeros.", "BigUint64Array", words);

writeFileSync(new URL("../lib/math-data.ts", import.meta.url), text);
