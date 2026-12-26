// Loops over input that is not always what it seems, and whose rare paths change what they read. See src/hoisting.ts and src/integers.ts.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const { RUNTIME, sanitized } = hasTier ? await import("../src/runtime") : ({} as never);

let seed = +(process.env.SEED ?? 1);
const pick = (forms: string) =>
  forms.split(" ¦ ").at((seed = (seed * 48271) % 2147483647) % forms.split(" ¦ ").length)!;
/** Lists, numbers, keys, expressions, statements and the heads of loops. */
const FORMS: Record<string, [plain: string, nested: string]> = {
  L: ["list ¦ list ¦ own ¦ own ¦ floats ¦ ints ¦ bytes ¦ o.list ¦ box.list ¦ made", "o.rows[K] ¦ grid[K] ¦ list ¦ own"],
  N: [
    "n ¦ m ¦ n ¦ m ¦ k ¦ k ¦ o.n ¦ box.n ¦ shared ¦ 0 ¦ 1 ¦ 2 ¦ L.length",
    "o.items[K].n ¦ +n ¦ (m ?? 1) ¦ (n | 0) ¦ -m",
  ],
  K: [
    "i ¦ i ¦ j ¦ N",
    "K + K ¦ K - K ¦ i * N + K ¦ N * K ¦ (K) % N ¦ Math.min(K + 1, L.length) ¦ Math.max(0, K - 1) ¦ Math.abs(K) ¦ L[K] ¦ (K >> 1) ¦ Math.min(K * K, N - 1)",
  ],
  E: [
    "L[K] ¦ L[K] ¦ L[i] ¦ N ¦ K ¦ t ¦ 0.5 ¦ text.charCodeAt(K)",
    "(E + E) ¦ (E + E) ¦ E * E ¦ (E - E) ¦ 1 / (E) ¦ (E) % N ¦ (E < E ? E : E) ¦ (N ? E : E) ¦ Math.max(E, E) ¦ Math.abs(E) ¦ Math.round(E) ¦ " +
      "(E ^ E) ¦ (L[K] ?? E) ¦ (L[K] || E) ¦ at(L, K, K, N) ¦ (E === E ? E : 1) ¦ (typeof N === 'number' ? E : 2) ¦ (text[K] === 'b' ? E : 3)",
  ],
  S: [
    "t += E; ¦ t += E; ¦ t = E; ¦ note(E); ¦ floats[K] = E; ¦ ints[K] += E; ¦ bytes[K] = E; ¦ own[K & 15] = E; ¦ own[i & 7] += E; ¦ made[j & 31] = E; ¦ k++; ¦ k = K;",
    "S S ¦ S S S ¦ if (E < E) { S } else { S } ¦ if (N) { S } ¦ if (i === 3) { S } ¦ if (E > 50) break; ¦ if (L[K] < N) continue; ¦ try { S } catch { S } ¦ " +
      "H { S } ¦ box.n = K; ¦ shared = K; ¦ o.n = K; ¦ own.push(E); ¦ if (i === 2) own.length = 3; ¦ if (i === 4) box.list = L; ¦ list[i & 7] = E; ¦ " +
      "own.pop(); ¦ if (i === 1) delete own[2]; ¦ grid[i & 1][j & 3] = E; ¦ if (i === 2) made.push(t);",
  ],
  H: [
    "for (let j = 0; j < N && fuel-- > 0; j++) ¦ for (let j = N; j > 0 && fuel-- > 0; j--) ¦ for (let i = 0; i < L.length && fuel-- > 0; i++)",
    "for (let j = K; j <= N && fuel-- > 0; j += N) ¦ for (let j = i * i; j < 30 && fuel-- > 0; j += i) ¦ for (const j of L) if (fuel-- < 0) break; else ¦ " +
      "for (const [j, m] of o.rows) ¦ for (let j = N; !(j >= N) && fuel-- > 0; j++)",
  ],
};
const expand = (text: string, depth: number): string =>
  text.replace(/\b[LNKESH]\b/g, name => expand(pick(FORMS[name][+(depth > 0 && pick("0 ¦ 1") === "1")]), depth - 1));
const functionOf = () => `(list, o, n, m, text) => {
  const [own, floats, ints] = [[1, 2, 3, 4, 5, 6.5, 7, 8], new Float64Array(9).fill(1.5), Int32Array.of(3, 1, 4, 1, 5, 9, 2, 6)];
  const [bytes, box, grid] = [new Uint8Array(${pick("ints.buffer ¦ 9")}), { n: 2, list: own }, [[1, 2], [3, 4, 5], own, [6]]];
  const made = [1];
  let [t, j, k, fuel] = [0, 1, 2, 60];
  ${expand("for (let i = 0; i < N && fuel-- > 0; i++) { S S }", 3)}
  return [t, k, own, floats, ints, bytes, box.n, made, grid, list];
}`;
const randomProgram = (count: number, hasBigInts = false) => `
let shared, hash;
const note = x => void (hash = (Math.imul(hash, 31) + (typeof x !== "number" ? 7 : Object.is(x, -0) ? 5 : (x * 16) % 1e9)) | 0);
const at = (list, x, y, width) => list[y * width + x];
const input = text => JSON.parse(process.argv[9] ?? text);
const ODD = ["6", "6", "0", "-0", "-2", "2.5", "1e999", "2147483647", "-2147483648", "2147483648", "4294967295", "4294967296", "9007199254740991", "94906267", '"3"', '"x"', "null", "true", "[2]", "{}"];
function attempt(f, name) {
  for (let round = 0; round < 7 * ODD.length; round++) {
    const value = (place, usual) => (round % 7 === place ? ODD[Math.floor(round / 7)] : usual);
    const numbers = "[4,0,2," + value(0, 1) + ",3,5,1,2]";
    const rows = "[[1,2],[2,1,0]," + value(1, "[0,3]") + "," + numbers + ",[1,1],[2,2],[0,0],[3,1]]";
    const items = "[" + Array(8).fill('{"n":' + value(2, 2) + '},{"x":0,"n":1}') + "]";
    const o = input('{"n":' + value(3, 4) + ',"list":' + numbers + ',"rows":' + rows + ',"items":' + items + "}");
    const list = input(value(4, numbers));
    const meddler = { valueOf: () => (list.length > 2 && list.pop(), (o.list = [9, 8, 7]), (shared = 5), 4) };
    (shared = 3), (hash = 0);
    try {
      const result = f(list, o, input(value(5, "7")), round === 1 ? meddler : ${hasBigInts ? "round < 7 ? (list[3] = o.n = 3n) :" : ""} input(value(6, "2")), round & 1 ? "abcabcb" : "ab\u3042b");
      console.log(name, round, Object.is(result[0], -0), result.join(" ").slice(0, 2000), String(shared), hash);
    } catch (error) {
      console.log(name, round, error.name, String(shared), hash);
    }
  }
}
${Array.from({ length: count }, (_, n) => `attempt(${functionOf().replace(/(t|own\[i & 7\]) \+?= [^;]*;(?!\n  for)/g, "$& if (typeof $1 === 'string') $1 = $1.slice(-9);")}, ${n});`).join("\n")}`;

/** Returns what the compiler has said and made. */
async function compare(text: string, flags: string[], env = {}) {
  using directory = scratch();
  const [source, exe, kept] = ["main.mjs", "exe", "kept"].map(directory.file);
  await Bun.write(source, text);
  const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--keep", kept];
  const built = await run([...cli, ...flags], { BUN_STATIC_VERIFY: "1", ...env }, 600);
  expect(built).toMatchObject({ code: 0 });
  expect(await run([exe], {}, 600)).toEqual({ ...(await run([process.execPath, source], {}, 600)), code: 0 });
  return { built, code: await Bun.file(join(kept, "program.ir")).text() };
}
const withTier = test.concurrent.skipIf(!hasTier);

withTier.each([
  ["closed", [], ""],
  ["BigInts", [], "1"],
  ["closed, all loops", [], "1"],
  ["checked", ["--check"], "1"],
  ["open", ["--without", "closed"], "1"],
])("random loops: %s", async (name, flags, all) => {
  await compare(randomProgram(25, name === "BigInts"), flags, { BUN_STATIC_HOIST_ALL: all });
});

withTier("what a loop does not get to is not done in front of it", async () => {
  const text = `
    const zero = process.argv.length >> 8;
    const read = (n, x, k) => { let t = 0; for (let i = 0; i < n; i++) if (i > 5) t += x.rows[k][k] * x.scale; return t; };
    const same = (list, x) => { let t = 0; for (let i = 0; i < list.length; i++) if (x === list[i]) t += x.inner.n; return t; };
    const divide = (n, a, b) => { let t = 0; for (let i = 0; i < n; i++) if (i < b) t += a % b; return t; };
    const grow = (n, from, to, k) => { for (let i = 0; i < n; i++) to.push(from[k]); return to.join(); };
    const things = [{ inner: { n: 1 } }, { inner: { n: 2 } }];
    for (const x of [undefined, null, 1.5, -1e300, true, "text", {}, { rows: [] }, { rows: [[]], scale: 1 }]) console.log(read(3 + zero, x, 1e8));
    for (const x of [undefined, null, 1.5, NaN, false, "text", { n: -1 }, things[zero]]) console.log(same(things, x));
    for (const b of [0, -1, 3]) console.log(divide(4 + zero, -(2 ** 31) + zero, b), divide(4, 7 + zero, b));
    for (const k of [0, 5, -1, 2 ** 28, 2 ** 31, 2 ** 40]) console.log(grow(9 + zero, [1].slice(k ? 1 : 0), [], k));`;
  await compare(text, [], { BUN_STATIC_HOIST_ALL: "1" });
});

withTier("an array of numbers has a string under another key", async () => {
  const text = `
    const [counts, keys] = [Int32Array.of(1, 2, process.argv.length), [0, 2, 1]];
    counts[keys[counts[2] + 5]] = "a" + counts[2];
    for (let i = 0; i < 5; i++) counts[keys[i]] += i;
    console.log(counts.join(), counts[keys[counts[2] + 5]]);`;
  await compare(text, []);
});

withTier("two indices that are mixed in the same way do not stall the build", async () => {
  const text = `
    const list = [1, 2, 3, process.argv.length];
    for (let i = 0; i < list[3]; i++) {
      let x = i, y = i;
      ${"x ^= x << 1, y ^= y << 1;".repeat(64)}
      list[y & 1] = list[x & 1] + 1;
    }
    console.log(list.join());`;
  await compare(text, []);
});

withTier("a loop gets a track unless it only follows links", async () => {
  const hasTrack = async (loop: string) => {
    const text = `const o = { n: process.argv.length, rows: [[1, 2], [3, 4]], next: null }; o.next = { ...o };
      function f(t) { ${loop} t += o.rows[o.n & 1][0] * o.rows[1][o.n & 1]; return t; } console.log(f(0));`;
    return (await compare(text, [])).code.length > (await compare(text, ["--without", "hoisting"])).code.length;
  };
  const counting = "for (let i = 0; i < o.n; i++)";
  const loops = [counting, counting + " if (t > 99) break; else", "for (let p = o; p; p = p.next)"];
  expect(await Promise.all(loops.map(hasTrack))).toEqual([!sanitized, !sanitized, false]);
});

withTier("a loop over a string has no iterator", async () => {
  function main() {
    const units = ["a", "\xe9", "\u3042", "\ud83d", "\ude00", "", "b".repeat(300 * process.argv.length)];
    function* inner(x: Iterable<string>): Generator<unknown> {
      yield yield* x;
      for (const c of x) yield c + c;
    }
    const some = (x: Iterable<string>) => {
      let seen = "";
      for (const c of x) {
        if (c === "a") continue;
        if (c === "\xe9") break;
        seen += c.codePointAt(0);
        x = "";
      }
      return seen.slice(-20);
    };
    for (const text of units.flatMap(a => units.flatMap(b => units.map(c => a + b + c)))) {
      const found = [[...text].slice(-4), [...inner(text)].slice(-8), text === "a", text.slice(-1) === "a"];
      console.log(JSON.stringify(found), [text, [text, "c"], new Set(text)].map(some).join());
    }
  }
  await compare(`setTimeout(${main});`, ["--check"]);
  const { built } = await compare(`for (const c of "ab" + process.argv.length) console.log(c);`, ["--explain"]);
  expect(built.out).not.toContain("TextSteps");
});

withTier("rounding keeps the sign", async () => {
  const sizes =
    "0, 5e-324, 0.25, 0.49999999999999994, 0.5, 0.5000000000000001, 1.5, 2.5, 2 ** 51 - 0.5, 2 ** 52 + 1, 1 / 0, NaN";
  await compare(
    `for (const x of [${sizes}]) for (const sign of [1, 1 - process.argv.length]) console.log(Math.round(sign * x), Math.abs(sign * x));`,
    [],
  );
});

withTier("all of the stack and the heap can be read", async () => {
  const text = `import { readFileSync } from "node:fs";
    let end = ${RUNTIME.STACK_BOTTOM};
    for (const line of readFileSync("/proc/self/maps", "utf8").split("\\n")) {
      const [from, to] = line.split("-").map(x => parseInt(x, 16));
      if (from <= end && end < to && line.split(" ")[1][0] === "r") end = to;
    }
    console.log(Math.min(end, ${RUNTIME.LOWER_END}));`;
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(source, text);
  expect(await run([process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe])).toMatchObject({
    code: 0,
  });
  expect(await run([exe])).toEqual({ out: RUNTIME.LOWER_END + "\n", errors: "", code: 0 });
});

withTier("a limit that is only compared may be absent", async () => {
  const text = `
    function count(o, list) {
      let t = 0;
      for (let i = -2; i < 3; i++) t = t * 2 + (i > o.limit) + (i >= o.limit) + !(i < o.limit) + (list[i] <= o.limit);
      return t;
    }
    for (const limit of ["", "null", "1", "0.5", "1e999", '"1"', '"a"', "true", "[]"])
      for (const list of ["[0, null]", '["", "b"]'])
        console.log(count(JSON.parse(process.argv[9] ?? (limit ? '{"limit":' + limit + "}" : "{}")), JSON.parse(list)));`;
  await compare(text, []);
});

withTier("sizes from JSON are guessed to be integers", async () => {
  const text = `
    function sum(list, { width }) { let t = 0; for (let i = 0; i < width; i++) t += list[i * width + 12]; return t; }
    console.log(sum(new Uint8Array(99).fill(1), JSON.parse(process.argv[9] ?? '{"width":9}')));`;
  // The second copy of the function has the product too, and repeats it in its checks.
  const products = async (without: string) => {
    const count = async (text: string) => (await compare(text, ["--without", without])).code.match(/^Mul /gm)!.length;
    return (await count(text)) - (await count(text.replace("i * width", "i - width")));
  };
  const [guessing, plain] = await Promise.all(["hoisting", "hoisting,integers"].map(products));
  expect(plain).toBe(1);
  expect(guessing).toBeGreaterThan(1);
});

withTier("the JSON of a file is not mixed with what the engine gives", async () => {
  const text = `
    class Point { constructor(x) { this.coordinate = x; } }
    try {
      const points = (await Bun.file(process.argv[2]).json()).map(x => new Point(x));
      await Bun.write(process.argv[3], points.map(p => p.coordinate * 2).join());
    } catch (error) {
      console.log(error.name, error.code, error.message);
    }`;
  const { built } = await compare(text, ["--explain"]);
  expect(Object.values(built).join()).toContain(".coordinate [V] null | false | true | f64 | String | Array | {}\n");
});
