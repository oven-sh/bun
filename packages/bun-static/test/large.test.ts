import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { statementsOf } from "../src/parse";
import { cutsOf } from "../src/skim";
import { makeSloppy, mayNeedSloppy, resolveAlone } from "../src/sloppy";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  const env = { ...bunEnv, BUN_STATIC_STATS: cmd.includes("-o") ? "1" : undefined };
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const COMMAND = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--no-bundle"];
const attempt = (cwd: string, ...flags: string[]) => run(cwd, ...COMMAND, ...flags);
/** Checks that the executable does what Bun does. */
async function build(cwd: string, ...flags: string[]) {
  const { stderr, exitCode } = await attempt(cwd, ...flags);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, "./main")).toEqual({ ...(await run(cwd, bunExe(), "main.mjs")), stderr: "", exitCode: 0 });
  // The engine's part of an executable differs from build to build.
  const [file, mark] = [readFileSync(`${cwd}/main`), "bun static tier image:\0\0"];
  return {
    hash: Bun.hash(file.subarray(file.readUInt32LE(file.indexOf(mark) + mark.length))),
    startsAgain: /starts again for (.*)/.exec(stderr)?.[1],
  };
}

/** Long enough to be a part of its own. */
const wall = (name: string) => `function ${name}() { return "${Buffer.alloc(140e3, "x")}"; }`;
const PROGRAM = `// @bun
import { basename } from "node:path";
var LIMIT = 3000;
function twice(x) { return 2 * x; }
function nameOf(o) { return o.name; }
var shape = {
  area(x) { return x * x; },
};
${wall("first")}
class Counter { #n = 0; add(x) { return this.#n += x; } }
function total(tool) {
  const counter = new Counter();
  for (let i = 0; i < LIMIT; i++) counter.add(twice(i) + tool.area(i) + nameOf(Counter).length);
  return counter.add(0);
}
function failure(list) {
  try { for (const o of list) nameOf(o); } catch (error) { return [error.message, /main.mjs:(\\d+)/.exec(error.stack)[1]]; }
}
${wall("second")}
var spare;
console.log(total(shape), failure([...Array(3000).fill({}), null]).join(), /(?<n>\\d+)/.exec("a12").groups.n, basename("a/b"));
console.log(first().length, second().length, typeof late, String(failure).includes("nameOf(o)"));
`;

describe.concurrent.skipIf(!hasTier)("large programs", () => {
  test("a saved profile gives what its recording gives, and outlasts edits", async () => {
    using cwd = tempDir("bun-static-large", { "main.mjs": PROGRAM });
    await build(cwd, "--record", "recording");
    const { hash } = await build(cwd, "--profile", "recording", "--save-profile", "saved");
    expect(await build(cwd, "--profile", "saved")).toEqual({ hash, startsAgain: undefined });

    let source = PROGRAM;
    for (const [before, after] of [
      ["var LIMIT", "function late() {\n\n}\nvar LIMIT"],
      ["twice(x) { return 2 * x", "twice(x, y = 4) { return y * x"],
      ["  area(x) { return x * x; },", "  area: x => x + 1,\n  text: `\n  area(x) { return x * x; },\n`,"],
      ["counter.add(twice", "if (i & 1) counter.add(twice"],
    ]) {
      expect(source).toContain(before);
      source = source.replace(before, after);
    }
    writeFileSync(`${cwd}/main.mjs`, source);
    await build(cwd, "--profile", "saved", "--check");
    expect((await attempt(cwd, "--profile", "recording")).stderr).toContain("is not a profile of this program");
  });

  test("a compiled compiler gives the same image each time, reports errors and leaves nothing behind", async () => {
    const source = PROGRAM + Array.from({ length: 30 }, (_, n) => wall("wall" + n)).join("\n");
    using cwd = tempDir("bun-static-large", { "main.mjs": source });
    expect(await build(cwd)).toEqual(await build(cwd));
    writeFileSync(join(cwd + "", "main.mjs"), source + 'eval("1");');
    const stderr = expect.stringMatching(/compiled the compiler\n[^]*error: .* direct eval/);
    const alone = () => run(cwd, "env", "BUN_STATIC_DIST=none", ...COMMAND);
    expect(await alone()).toMatchObject({ stderr, exitCode: 1 });
    writeFileSync(join(cwd + "", "main.mjs"), source + 'import lost from "./lost.txt" with { type: "file" };');
    for (const result of [await alone(), await attempt(cwd)])
      expect(result).toMatchObject({ stderr: expect.stringContaining("Could not resolve"), exitCode: 1 });
    expect(readdirSync(cwd + "").sort()).toEqual(["main", "main.mjs"]);
  });

  test("a compiled compiler ends with its command", async () => {
    using cwd = tempDir("bun-static-large", { "main.mjs": PROGRAM + `/*${Buffer.alloc(4e6, " ")}*/` });
    const env = { ...bunEnv, BUN_STATIC_STATS: "1" };
    await using proc = Bun.spawn(COMMAND, { cwd: `${cwd}`, env, stderr: "pipe" });
    for await (const bytes of proc.stderr) if (Buffer.from(bytes).includes("top-level")) proc.kill("SIGKILL");
    await proc.exited;
    expect([proc.signalCode, readdirSync(`${cwd}`).includes("main")]).toEqual(["SIGKILL", false]);
  });

  test.skipIf(isASAN)("a disk that has no room for the prebuilt heap", async () => {
    using cwd = tempDir("bun-static-large", {
      "main.mjs": "// @bun\nvar list = Array.from({ length: 9000 }, (_, n) => ({ n }));\nconsole.log(list.length);",
    });
    await build(cwd, "--sealed");
    const limited = `trap "" XFSZ; ulimit -f ${(Bun.file(`${cwd}/main`).size >> 10) - 1}; exec "$0" "$@" --sealed`;
    const stderr = expect.stringContaining("EFBIG");
    expect(await run(cwd, "bash", "-c", limited, ...COMMAND)).toMatchObject({ stderr, exitCode: 1 });
  });

  test.each(["throw new Error()", "onmessage = () => process.exit()"])("a helper that ends by %s", async code => {
    const script = `import { Helper } from "../src/parts/helpers";
      globalThis.Worker = Worker.bind(null, URL.createObjectURL(new Blob(["${code}"])), {});
      const helper = new Helper("");
      for (const n of "12") await helper.ask("entries").catch(() => console.log(n));`;
    expect(await run(import.meta.dir, bunExe(), "-e", script)).toMatchObject({ stdout: "1\n2\n", exitCode: 0 });
  });

  test("a saved profile that has been tampered with", async () => {
    using cwd = tempDir("bun-static-large", {
      "main.mjs": `// @bun
        class Pair { constructor(a, b) { this.a = a; this.b = b; } }
        function swap(o) { const { a } = o; o.a = o.b; o.b = a; return a.length + ["v", "w", "xx", "yy", "zzz"][a.length]; }
        let [pair, text] = [new Pair("one", [2]), ""];
        for (let n = 0; n < 3000; n++) text = text.slice(-20) + swap(pair);
        console.log(text);`,
    });
    await build(cwd, "--record", "recording");
    await build(cwd, "--profile", "recording", "--save-profile", "saved");
    const saved = readFileSync(`${cwd}/saved`);
    // See "factsAt" of profile.ts.
    for (const change of [
      (facts: number[]) => facts.with(6, facts[6] + 65536),
      (facts: number[]) => facts.with(1, 17).with(6, -1),
    ]) {
      const revive = (_: string, x: any) => (Array.isArray(x) && x.length === 7 ? change(x) : x);
      const edit = (json: string) => JSON.stringify(JSON.parse(json, revive));
      const text = `${Bun.zstdDecompressSync(saved)}`.replace(/(?<=^\d+\t).*/gm, edit);
      writeFileSync(`${cwd}/saved`, Bun.zstdCompressSync(text));
      await build(cwd, "--profile", "saved");
    }
    // A changed bit may only pick another copy of the same text.
    const intact = Bun.zstdDecompressSync(saved);
    for (let at = saved.length >> 1; at < saved.length; at += 7)
      expect(intact.equals(await Bun.zstdDecompress(saved.with(at, saved[at] ^ 16)).catch(() => intact))).toBe(true);
  });

  test("Unicode properties in every plane", async () => {
    const patterns = [
      ...[/\p{Cn}/u, /\P{Co}/u, /\p{NChar}/u, /\p{DI}/u, /[^\p{L}\p{ExtPict}]/iu, /\p{sc=Han}/u],
      ...[/[\p{L}\u{50010}-\u{60020}]/u, /[\p{L}\ud900\udc10]/u, /[\p{Cn}--[\u{70001}]]/v],
    ];
    using cwd = tempDir("bun-static-large", {
      "main.mjs": `// @bun
      for (const pattern of [${patterns}]) {
        let hash = 0;
        for (let c = 0; c < 0x110000; c++) if (pattern.test(String.fromCodePoint(c))) hash = (hash * 31 + c) | 0;
        console.log("" + hash);
      }`,
    });
    await build(cwd);
  });

  test("the system library does not depend on the environment of the build", async () => {
    const script = 'console.log(Bun.hash(require("../src/system").systemLibrary().source))';
    const hashIn = (mode: string) => run(import.meta.dir, "env", `NODE_ENV=${mode}`, bunExe(), "-e", script);
    expect(await hashIn("production")).toEqual({ ...(await hashIn("development")), exitCode: 0 });
  });

  test("a preload that prints", async () => {
    const files = { "bunfig.toml": 'preload = "./hello.js"', "hello.js": 'console.log("data")' };
    using cwd = tempDir("bun-static-large", { ...files, "main.mjs": "// @bun" });
    expect(await attempt(cwd)).toMatchObject({ exitCode: 0 });
  });

  test("sloppy code needs no second prelude", async () => {
    using cwd = tempDir("bun-static-large", {
      "main.cjs": "exports.f = function (o) { return [typeof this, delete o.a, [...arguments]].join(); };",
      "main.mjs": 'import { f } from "./main.cjs"; console.log(f.call(1, Object.freeze({ a: 1 })));',
    });
    const { stderr } = await run(cwd, ...COMMAND.slice(0, -1), "--without", "inference");
    expect(stderr).not.toContain("starts again");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("what is computed in line needs no second prelude", async () => {
    using cwd = tempDir("bun-static-large", {
      "main.mjs": `// @bun
function f(n) { let s = 0; for (let i = 0; i < n; i++) s += Math.fround(i / 3) + Math.round(i / 7) + Math.sqrt(i); return s; }
console.log(f(process.argv.length * 50));`,
    });
    expect((await build(cwd)).startsAgain).toBeUndefined();
  });

  test("a key that the text does not show", async () => {
    using cwd = tempDir("bun-static-large", {
      "main.mjs": '// @bun\nconsole.log("a"["\\x66ontcolor"]("red"), -5n);',
    });
    expect((await build(cwd)).startsAgain).toBe("fontcolor");
  });

  test("a finished bundle, in which the quick search for declarations goes wrong", async () => {
    using cwd = tempDir("bun-static-large", {
      "note.txt": "an asset",
      "main.mjs": `#!/usr/bin/env bun\n// @bun
        import fs, { existsSync as exists } from "fs";
        import * as os from "node:os";
        import note from "./note.txt" with { type: "file" };
        var __esm = f => () => f() + 1, init = __esm(() => { console.log("init"); });
        import nodeFetch from "node-fetch";
        var of = 4, half = of / 2 + "/;import a from 'os'; //";
        var none = {} / 2 + "/;import b from 'os'; //";
        console.log(half, none, typeof nodeFetch, { eval(x) { return x; } }.eval("1"));
        var ratio = {}
          / 2, text = "/;var inside = 1; //";
        export const answer = !0;
        export { ratio };
        console.log(fs.readFileSync(note, "utf8"), exists(note), os.default.EOL === os.EOL, init(), init(), ratio, text, answer);`,
    });
    await build(cwd, "--check");
  });

  test.each([
    ['import "./other.js";', "no finished bundle"],
    ['await import("./other.js");', "no finished bundle"],
    ['var x = 1; eval("x");', "direct eval"],
    ['var x = 1;\nif (eval("x")) {\n}', "direct eval"],
    ["export default {};", "exports default"],
    ["var{$1:a}=RegExp;", "needs the output"],
    ["// Written by hand\nlet a = 1, a = 2;", "needs the output"],
    ["// @bun @bun-cjs\n(function(exports) {})", "needs the output"],
  ])("--no-bundle refuses %s", async (source, message) => {
    using cwd = tempDir("bun-static-large", { "main.mjs": source.replace(/^(?!\/)/, "// @bun\n") });
    expect(await attempt(cwd)).toMatchObject({ stderr: expect.stringContaining(message), exitCode: 1 });
  });
});

test.each([
  "var a = '};var b';var c = `${{ d: `;var e` }.d};var f`;function g() { var h; }class I {}",
  "var a = /[/];var b/;if (a) /;var c/.test(a);var d = (a) / 2;var e = a++ / 2;let f = typeof /;var g/;",
  "var a; // ;var b\n/* ;var c */async function d() {}const e = a.return / 2;var f = 1 / 2;",
  "function a(b) { return  /[}]/.test(b  / 2, '/') }var c = [(1) / 2, '/', /* ] */ /]/];var d = (c /* */ / 2);var e = '/';",
  "var of = {} / 2;var a = of / 2;function b() { for (const {} of /}/) return of / 2 }var c = 1 / 2;{}\n/;var d/;",
])("the cuts of %s", source => {
  const declarations = statementsOf(source).filter(s => s.type.endsWith("Declaration"));
  expect(cutsOf(source)).toEqual(Array.from(declarations, s => s.start));
});

test.each([
  "a = 1; { var a; } p++; for (let b; ; ) b = 1; function f(c) { [c, f] = p.arguments; }",
  "a = 1",
  "{ let a; } a++",
  "function f(b = (a = 1)) { var a; }",
  "function f() { var a; } for ({ a } of p);",
  "class A { static { var a; } } a = 1",
  "if (p) { function f() {} }",
  "function f() { f.arguments; }",
  "with (p);",
])("whether sloppy code has to be resolved: %s", body => {
  const [[{ expression: file }], undeclared] = [statementsOf(`(function (p) { ${body} })`), new Map()];
  expect(mayNeedSloppy(file)).toBe(makeSloppy(resolveAlone(file), undeclared).length + undeclared.size > 0);
});
