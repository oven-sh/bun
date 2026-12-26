// Random functions that append to strings and keep some of them on the way. See src/parts/appends.ts.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

let seed = +(process.env.SEED ?? 1);
const pick = (forms: string) =>
  forms.split(" ¦ ").at((seed = (seed * 48271) % 2147483647) % forms.split(" ¦ ").length)!;
const FORMS: Record<string, [plain: string, nested: string]> = {
  V: ["a ¦ a ¦ b", "a"],
  E: [
    'piece() ¦ piece() ¦ piece() ¦ "x" ¦ n ¦ V.length ¦ short(V) ¦ V.slice(-30) ¦ "" ¦ V[1]',
    "(flip() ? E : E) ¦ E + E ¦ short(V += E) ¦ (V += E, E) ¦ short(V, V += E) ¦ (V = E) ¦ fail() ¦ PAUSE ¦ short(V + (V += E))",
  ],
  S: [
    "V += E; ¦ V += E; ¦ V += E; V += E; ¦ V = V + E; ¦ V += E + '.'; ¦ V += `<${E}>`; ¦ kept.push(V.length);",
    "S S ¦ S S S ¦ if (flip()) { S } else { S } ¦ for (let n = 0; n < 4; n++) { S S } ¦ try { S S } catch { S } ¦ try { S } finally { S } ¦ " +
      "{ const old = V; S S kept.push(old); } ¦ { const old = V; S S kept.push(old.length, old === V); } ¦ V = V; ¦ V = V + E; ¦ kept.push(V); ¦ " +
      "{ let old = V; try { S old = V; S fail(); } catch { kept.push(old.length); } } ¦ kept.push(V += E); ¦ keys.add(V); ¦ " +
      "if (V.length < 50) V += short(V) && V.length < 50 ? a : b; ¦ kept.push(TEMPLATE); ¦ flip() && (V += E); ¦ V = V += E;",
  ],
};
const expand = (text: string, depth: number): string =>
  text
    .replaceAll("TEMPLATE", () => pick("`${V}` ¦ `${V}${V += E}` ¦ `<${V}`"))
    .replace(/\b[VES]\b/g, name => expand(pick(FORMS[name][+(depth > 0 && pick("0 ¦ 1") === "1")]), depth - 1));
function functionOf(n: number) {
  const [head, pause] = [
    ["function", "piece()"],
    ["function*", "(yield)"],
    ["async function", "(await piece())"],
  ][(n % 4) % 3];
  const body = expand(
    '() { let a = "", b = "b", n = 0; try { for (; n < 12; n++) { S S S } } catch {} kept.push(a, b); }',
    4,
  );
  return head + body.replaceAll("PAUSE", pause);
}
const MAIN = `let state = 1, kept, keys;
  const below = n => (state = (state * 48271) % 2147483647) % n, flip = () => below(2), fail = () => below(12) ? "" : null.x;
  const piece = () => below(60) ? "abcdefghijklmnopqrstuvwxyz".substr(below(26), below(20)) : flip() ? "\\u3042" : "-".repeat(300);
  const short = s => (kept.push(s), String(s).slice(0, 5));
  setTimeout(async () => {
    for (const f of FUNCTIONS) {
      [kept, keys] = [[], new Set()];
      for (let n = 0; n < 40; n++) for (const _ of (await f()) ?? []);
      console.log([...kept, ...keys].reduce((sum, x) => Bun.hash(JSON.stringify([x]), sum), 0n));
    }
  });`;

test.skipIf(!hasTier)(
  "an append changes no string that something else has",
  async () => {
    using directory = scratch();
    const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
    await Bun.write(
      source,
      `const FUNCTIONS = [${Array.from({ length: 400 }, (_, n) => functionOf(n) + "\n")}]; ${MAIN}`,
    );
    const expected = await run([process.execPath, source], {}, 600);
    for (const flag of ["--record", "--profile"]) {
      const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
      expect(await run([...cli, "--sealed", flag, profile], {}, 600)).toMatchObject({ code: 0 });
      expect(await run([exe], {}, 600)).toEqual({ ...expected, code: 0 });
    }
  },
  900_000,
);

test.concurrent.skipIf(!hasTier).each(["", "--sealed --without inference"])(
  "sums share what is behind a string %s",
  async flags => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    function main() {
      let [seed, hash] = [process.argv.length, 0];
      const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      for (let round = 0; round < 200; round++) {
        const word = () => ["a", "ab", "a".repeat(40), "", "b", "\u3042"][below(5 + (round & 1))];
        const kept: string[] = [];
        for (let n = 0, s = "xyz".repeat(round & 2 ? 600 : 200); n < 100; n++) {
          kept.push(s + word(), `${s}${word()}${word()}`, s.slice(below(3), -1 - below(3)) + word());
          const head = s.slice(0, 300);
          if (round & 2) (kept.push(s + head, `${s}${word()}${head}`), (s = word() + s));
          s += word() + word();
          if (!below(9)) s = kept[below(kept.length)];
        }
        for (const s of kept) for (let n = 550; n < s.length; n++) hash = (hash * 31 + s.charCodeAt(n)) | 0;
      }
      console.log(hash);
    }
    await Bun.write(source, `setTimeout(${main});`);
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
    expect(await run([...cli, ...flags.split(" ").filter(Boolean)], {}, 600)).toMatchObject({ code: 0 });
    expect(await run([exe], {}, 600)).toEqual({ ...(await run([process.execPath, source], {}, 600)), code: 0 });
  },
);
