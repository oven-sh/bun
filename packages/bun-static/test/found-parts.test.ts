// What test/fuzzers/parts has found. Each program has to print what it does with Bun.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const PARTS = ["--without", "inference"];
const BUILDS: [name: string, flags: string[], profiles?: boolean][] = [
  ["main.js", [...PARTS, "--check"]],
  ["main.js", ["--sealed"], true],
  ["lowering.js", ["--without", "closed"]],
  ["disturbed.js", PARTS, true],
  ["recursion.js", PARTS],
  ["recursion.js", []],
  ["recursion.js", ["--without", "closed"]],
  ["long-loop.js", PARTS],
  ["late-handler.js", PARTS],
  ["big-views.js", PARTS],
  ["class-keys.cjs", PARTS],
  ["class-keys.cjs", ["--without", "parts"]],
  ["compared-methods.js", PARTS],
  ["compared-methods.js", ["--without", "parts"]],
  ["modules/main.js", [...PARTS, "--without", "linker"]],
  ["modules/main.js", ["--sealed", "--without", "linker"]],
];
for (const [name, flags, profiles] of BUILDS)
  test.concurrent.skipIf(!hasTier)(
    `${name} ${flags.join(" ")}`,
    async () => {
      using directory = scratch();
      const [source, exe, profile] = [
        join(import.meta.dir, "found/parts", name),
        ...["exe", "profile"].map(directory.file),
      ];
      const build = async (...more: string[]) => {
        const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
        expect(await run([...cli, ...flags, ...more], {}, 600)).toMatchObject({ code: 0 });
      };
      if (profiles) (await build("--record", profile), await run([exe, "train"]));
      await build(...(profiles ? ["--profile", profile] : []));
      const [actual, expected] = await Promise.all([run([exe], {}, 600), run([process.execPath, source], {}, 600)]);
      expect(actual).toEqual({ ...expected, code: 0 });
    },
    900_000,
  );

test.concurrent.skipIf(!hasTier).each([
  ["an await at the top level", "const count = await process.argv.length; console.log(count);"],
  ["an async generator", "(async function* () { yield 1; })().next().then(console.log);"],
  ["deleting a stack", "const error = new Error(); delete error.stack; console.log(error.stack);"],
  ["a direct eval", "console.log((text => eval(text))(process.argv[2]));"],
  ["a formula", "for (const { length } of process.argv) console.log(isFinite(Math.fround(length)));"],
  ["the name of a rare formula", "for (const { tanh, length } of process.argv) console.log(tanh(length * 2));"],
  [
    "a stretch that reads a property of a number",
    "const wrap = x => ({ x: x.value ?? x }); function f(n) { let sum = 0; for (let k = 0; k < n; k++) sum += wrap(k * 2).x; return sum; } console.log(f(process.argv.length));",
  ],
  ["an argument by name", "console.log(process.argv.map(function (name) { return arguments[name]; }));"],
  ["import.meta", "console.log(typeof import.meta[process.argv[2]]);"],
])(
  "%s does not compile the prelude twice",
  async (_, program) => {
    using directory = scratch();
    await Bun.write(directory.file("main.js"), program);
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), directory.file("main.js")];
    const { code, errors } = await run([...cli, "-o", directory.file("exe"), ...PARTS], { BUN_STATIC_STATS: "1" }, 600);
    expect([errors.match(/(ran|linked) the prelude|starts again.*/g), code]).toEqual([["linked the prelude"], 0]);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier).each([
  [
    "counts its blocks",
    "async function run_$(p) { const [a, b = await 1, ...c] = await p, [d] = await p; return [a, b, c, d]; }",
  ],
  ["always throws", "function C_$(a) { if (true) throw a; return a; } function run_$() { return new C_$(1).e; }"],
  [
    "is taken for another",
    "function run_$(list, o, a, b) { const C = class { #a; static x = list.map(() => o.#a).find(() => a); static { log(b); } }; }",
  ],
])(
  "the audit follows a function that %s",
  async (_, text) => {
    using directory = scratch();
    const [file, kinds] = [directory.file("finding.json"), ["arr", "obj", "bool", "any"]];
    const mode = { flags: text.includes("class") ? ["--sealed"] : [], profile: "fresh" };
    await Bun.write(
      file,
      JSON.stringify({
        case: { seed: 1, text, rounds: 200, kinds, isAsync: text.startsWith("async") },
        mode,
        plan: { seed: 1, change: -1 },
      }),
    );
    const again = [process.execPath, join(import.meta.dir, "fuzzers/parts/reduce.ts"), file];
    expect((await run(again, { AGAIN: "1", BUN_STATIC_AUDIT: "1" }, 600)).out).toContain("passes");
  },
  900_000,
);
