// The built-ins that code in parts has in line (math.ts, binary.ts), in loops and with the operands that they have to give up.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build, run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const words = (text: string) => text.split(" ");
const OF_ONE = [
  ...words("floor ceil trunc round abs sign sqrt fround clz32 min sin log2 cbrt exp").map(name => `Math.${name}(a)`),
  ...words("isNaN isFinite isInteger isSafeInteger").map(name => `Number.${name}(a)`),
  ...words(
    "Number(a) isNaN(a) isFinite(a) floor(a) round(a) Math.abs(a|0) Math.abs(a>>>0) a**2 a**3 a**7 a**16 a**17 a**0.5 2**a",
  ),
  ...[1, 3, 1024, 65521, 1e9 + 7, 2 ** 31 - 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, 2.5].map(by => `a * 16807 % ${by}`),
  ...[2, 3, 7, 10, 65521, 2 ** 24 - 1].map(by => `(a - 2) % ${by}`),
  "(clamped[0] = a, clamped[0])",
  "Number.NaN ?? Number.Infinity ?? a * Math.PI",
  "a + 10 ** 23 + 3 ** 40 + 10 ** 308 / 7 ** 300",
];
const OF_TWO = [
  ...words("min max pow atan2 hypot imul").map(name => `Math.${name}(a, b)`),
  ...words("Math.min(a|0,b|0) Math.max(a>>>0,b&7,3) Math.max((a|0)*(b|0),-1) Math.max(a,b,1,a,2) a**b a/2%b list[a*b]"),
  "(list[(x = (a | 0) * (b | 0))], x)",
  "{ [a, b] = [b, a]; x = a - b; }",
];
const DATA = words("Int8 Uint8 Int16 Uint16 Int32 Uint32 Float32 Float64 BigInt64 BigUint64");
const ofData = (call: (type: string) => string) =>
  DATA.flatMap(type => ["", ", true", ", c"].map(order => `data.${call(type)}${order})`));
const WIDE = words("Int16 UInt16 Int32 UInt32 Uint32 Float Double BigInt64 BigUInt64");
const BUFFER = ["Int8", "UInt8", ...WIDE.flatMap(type => [type + "LE", type + "BE"])];

const tables = (all: string[], operands: string, result = "x") =>
  all.map(
    code => `table(${JSON.stringify(code)}, (a, b, c) => {
      let x;
      for (let n = 0; n < rounds; n++) ${code[0] === "{" ? code : `x = ${code};`}
      return ${result};
    }, ${operands});`,
  );
const SOURCE = `import { NUMBERS, ODD, table } from ${JSON.stringify(join(import.meta.dir, "shortcuts/show.mjs"))};
const rounds = process.argv.length + 1;
const { floor, ceil: round } = Math;
const ALL = [...NUMBERS, ...ODD, 2.5, 254.5, 255.5, -0.2, -128, -129, 32767.5, -(2 ** 31), 2 ** 32 - 1, 2 ** 47 + 1, 5e-324, -1e308];
const POSITIONS = [0, -0, 1, 4, 5, 8, 9, 10, 11, 12, -1, 0.5, 2 ** 32, NaN, undefined, "1"];
const ORDERS = [true, false, undefined, 1, ""];
const [clamped, list, bytes] = [new Uint8ClampedArray(1), [5, 6, 7], Buffer.from(new ArrayBuffer(16), 2, 12)];
const data = new DataView(bytes.buffer, 2, 12);
function contents() {
  const text = Buffer.from(bytes.buffer).toString("hex");
  return (bytes.write("01827ff3fffffffff87f80c0", "hex"), text);
}
function all() {
  contents();
  ${[
    ...tables(OF_ONE, "ALL"),
    ...tables(OF_TWO, "ALL, ALL"),
    ...tables(
      ofData(type => `get${type}(a`),
      "POSITIONS, [0], ORDERS",
    ),
    ...tables(
      ofData(type => `set${type}(a, b`),
      "POSITIONS, [-2.5, 0x89abcdef, 1e21, '7', -5n], ORDERS",
      "[x, contents()]",
    ),
    ...tables(
      BUFFER.map(type => `bytes.read${type}(a)`),
      "POSITIONS",
    ),
    ...tables(
      BUFFER.map(type => `bytes.write${type}(b, a)`),
      "POSITIONS, [...ALL.filter(x => x !== Infinity && x !== -Infinity), -1n, 2n ** 63n, 2n ** 64n]",
      "[x, contents()]",
    ),
    ...tables(
      ["a.getUint8(1)", "a.readUInt8(1)"],
      "[data, bytes, 1, { getUint8: x => -x, readUInt8: x => -x }, Object.create(data)]",
    ),
  ].join("\n")}
}
all();
for (const o of [Math, Number, DataView.prototype, Buffer.prototype])
  for (const name of ["abs", "max", "pow", "isInteger", "getUint8", "setInt32", "readUInt32BE"]) o[name] = () => name;
all();`;

describe.concurrent.skipIf(!hasTier)("in line", () => {
  test.each([
    ["without a profile", [[]]],
    ["with a profile", [["--record"], ["--profile"]]],
  ])(
    "built-ins behave as in Bun %s",
    async (_, builds: string[][]) => {
      using directory = scratch();
      const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
      await Bun.write(source, SOURCE);
      const expected = await run([process.execPath, source], {}, 600);
      for (const flags of builds) {
        expect(
          await build(
            source,
            exe,
            flags.flatMap(flag => [flag, profile]),
          ),
        ).toBe("");
        const { out, code } = await run([exe], {}, 600);
        expect(out.split("\n")).toEqual(expected.out.split("\n"));
        expect([code, expected.code]).toEqual([0, 0]);
      }
    },
    900_000,
  );

  test("an element is whole after a read of its bits", async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `globalThis.f = list => {
        let count = 0;
        for (let n = 0; n < list.length; n++) if ((list[n] | 0) !== list[n]) count = (count + 1) | 0;
        return count;
      };
      for (const list of [JSON.parse("[1, 1.5, 3e9]"), new Uint8Array(process.argv.length)]) console.log(f(list));`,
    );
    expect(await build(source, exe, [])).toBe("");
    expect(await run([exe])).toEqual({ out: "2\n0\n", errors: "", code: 0 });
  }, 900_000);

  test("a read sees a store to a kind of array that it has not met", async () => {
    using directory = scratch();
    const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
    await Bun.write(
      source,
      `globalThis.f = (list, adds) => {
        let sum = 0;
        for (let n = 0; n < list.length; n++) {
          list[n] = (list[n] * 3 + 1) & 255;
          if (adds) sum = (sum + list[n]) | 0;
        }
        return sum;
      };
      for (let n = 0; n < 3000; n++) f(new Uint8Array(50), false), f(JSON.parse("[1,2,3,4,5,6,7,8,9]"), true);
      console.log(f(new Uint8Array(4).fill(5), true));`,
    );
    for (const flag of ["--record", "--profile"]) {
      expect(await build(source, exe, [flag, profile])).toBe("");
      expect(await run([exe])).toEqual({ out: "64\n", errors: "", code: 0 });
    }
  }, 900_000);

  test("a loop sees what another thread stores", async () => {
    using directory = scratch();
    const exe = directory.file("exe");
    expect(await build(join(import.meta.dir, "spins.mjs"), exe, [])).toBe("");
    expect(await run([exe])).toEqual({ out: "1\n".repeat(4), errors: "", code: 0 });
  }, 900_000);

  test("a loop has their operations", async () => {
    using directory = scratch();
    const [source, exe, kept] = ["main.mjs", "exe", "kept"].map(directory.file);
    await Bun.write(
      source,
      `globalThis.f = (data, x) => {
        for (let n = 0; n < 99; n++) x = Math.min((x * data.getInt8(n)) % 1000000007, 0.5);
        return x;
      };
      for (const word of process.argv) f(new DataView(new ArrayBuffer(99)), word.length);`,
    );
    expect(await build(source, exe, ["--keep", kept])).toBe("");
    const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
    const code = parts.map(name => readFileSync(join(kept, name), "utf8")).find(text => text.includes("1000000007"));
    expect(words("Load8S MulHigh FMin").filter(op => !code!.includes(op))).toEqual([]);
  }, 900_000);
});

describe.concurrent.skipIf(!hasTier)("a loop that also makes calls", () => {
  test("reads the byte of a lookup in line", async () => {
    using directory = scratch();
    const [source, exe, kept] = ["main.mjs", "exe", "kept"].map(directory.file);
    await Bun.write(
      source,
      `const table = Int32Array.from({ length: 256 }, (_, n) => n * n);
      function* cuts(bytes) {
        for (let n = 0, hash = 0; n < bytes.length; n++) {
          hash = ((hash << 1) + table[bytes[n]]) | 0;
          if (hash !== 1000000007) yield [String(hash), String(n).padStart(2)].join();
        }
      }
      for (const text of ['"12a"', '[1, 0.5, -1, "2", "length", null]', "0"]) {
        const unforeseen = globalThis[process.argv[9] ?? "Buffer"].from(text);
        console.log(...cuts(JSON.parse(text) || unforeseen));
      }`,
    );
    expect(await build(source, exe, ["--keep", kept, "--without", "inference,system"])).toBe("");
    expect(await run([exe])).toMatchObject({ out: (await run([process.execPath, source])).out, code: 0 });
    const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
    const code = parts.map(name => readFileSync(join(kept, name), "utf8")).find(text => text.includes("1000000007"));
    // The load of a tag ends in another number.
    expect(/^Load8Z \d+ 0 0$/m.test(code!)).toBe(true);
  }, 900_000);
});
