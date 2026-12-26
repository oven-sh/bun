import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const build = (source: string, exe: string, env: Record<string, string>, ...flags: string[]) =>
  run(
    [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed", "--no-bundle", ...flags],
    env,
    600,
  );
async function solve(text: string) {
  using directory = scratch();
  const [source, exe, why] = ["main.mjs", "exe", "why"].map(directory.file);
  await Bun.write(source, "// @bun\n" + text);
  const { errors, code } = await build(source, exe, { BUN_STATIC_EXPLAIN: why, BUN_STATIC_STATS: "1" });
  expect(code, errors).toBe(0);
  const [, steps, operations, uses] = /(\d+) steps (\d+) operations.* (\d+) words of uses/.exec(errors)!;
  return { work: +steps + +operations + +uses, explanation: await Bun.file(why).text() };
}

test.concurrent.skipIf(!hasTier).each(["", "1"])(
  "changes that the reader does not see, with BUN_STATIC_DOUBT=%s",
  async BUN_STATIC_DOUBT => {
    using directory = scratch();
    const [source, exe] = [join(import.meta.dir, "parts/solved.js"), directory.file("exe")];
    const [{ out }, profile] = [await run([process.execPath, source]), directory.file("profile")];
    for (const flags of [[], ["--record", profile], ["--profile", profile]]) {
      expect(await build(source, exe, { BUN_STATIC_DOUBT }, ...flags)).toMatchObject({ code: 0 });
      expect(await run([exe])).toMatchObject({ out, errors: "", code: 0 });
    }
  },
);

test.concurrent.skipIf(!hasTier)("values that only the runtime hands out", async () => {
  using directory = scratch();
  const [source, exe] = [join(import.meta.dir, "parts/back-doors.cjs"), directory.file("exe")];
  const outs = new Set<string>();
  for (const [BUN_STATIC_DOUBT, without] of [
    ["", "inference,solver"],
    ["", "inference"],
    ["1", "inference"],
  ]) {
    const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed"];
    expect(await run([...command, "--without", without], { BUN_STATIC_DOUBT }, 600)).toMatchObject({ code: 0 });
    for (const ENGINE of ["", "early", "late"]) {
      const result = await run([exe], { ENGINE });
      expect(result).toMatchObject({ out: expect.stringContaining("suppressed string"), errors: "", code: 0 });
      outs.add(ENGINE + result.out);
    }
  }
  expect(outs.size).toBe(3);
});

test.concurrent.skipIf(!hasTier)("reflection on a typed array that is too long for the static heap", async () => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(
    source,
    `// @bun
    const bytes = new Uint8Array(+process.argv[2]);
    function list() {
      for (const key of Object.getOwnPropertySymbols(bytes)) console.log(key);
      for (const key of Object.getOwnPropertySymbols(bytes.fill)) console.log(key);
      for (const key of Object.getOwnPropertySymbols(Object.create(bytes))) console.log(key);
      return bytes.length;
    }
    console.log(list());`,
  );
  expect(await build(source, exe, {})).toMatchObject({ code: 0 });
  for (const length of ["8", "6e8"])
    expect(await run([exe, length])).toEqual({ out: `${+length}\n`, errors: "", code: 0 });
});

test.concurrent.skipIf(!hasTier)("an import from CommonJS in a program that is bundled here", async () => {
  using directory = scratch();
  const [source, other, exe, why] = ["main.mjs", "other.cjs", "exe", "why"].map(directory.file);
  await Bun.write(other, "module.exports = () => ({ a: 1 });");
  await Bun.write(source, `import f from "./other.cjs"; function of_import(o) { return o.a; } of_import(f());`);
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed"];
  await run([...command, "--without", "inference"], { BUN_STATIC_EXPLAIN: why }, 600);
  expect(await Bun.file(why).text()).toMatch(/^get\tof_import\S+\t\d+\t\d+\tslot/m);
});

async function bundleWithHelpers(directory: ReturnType<typeof scratch>, options: Partial<Bun.BuildConfig>) {
  const files = {
    "module.mjs": "export let value = { a: 1 }; export const change = v => (value = v);",
    "other.mjs": "export const value = { a: 2 };",
    "whole.cjs": "module.exports = { value: { a: 3 } };",
    "members.cjs": "exports.value = { a: 4 };",
    "optional.cjs": "module.exports = { value: { a: 5 } };",
    "main.mjs": `import * as module from "./module.mjs"; import * as members from "./members.cjs"; import whole from "./whole.cjs";
      function of_namespace(o) { return o.a; }
      function show(from) { console.log(from.value.a); }
      console.log(of_namespace(require("./other.mjs").value));
      try { show(require("./optional.cjs")); } catch {}
      for (const from of [module, members, whole]) {
        show(from);
        try { from.value = { b: 0, a: "stored" }; } catch (error) { console.log(error.name); }
        show(from), module.change({ c: 0, b: 0, a: [] }), show(from);
        try { Object.defineProperty(from, "value", { value: { d: 0, a: null } }); } catch (error) { console.log(error.name); }
        show(from);
      }`,
  };
  for (const [name, text] of Object.entries(files)) await Bun.write(directory.file(name), text);
  return (await Bun.build({ target: "bun", ...options, entrypoints: [directory.file("main.mjs")] })).outputs[0].text();
}

// If the bundler has changed one, compare it with `call_helper` of solver/builtins.h before adding its hash.
test.skipIf(!hasTier)("the solver knows the helpers of this bundler", async () => {
  using directory = scratch();
  const { helpersIn } = await import("../src/parts/solver");
  for (const syntax of [false, true])
    for (const setters of [false, true]) {
      const text = await bundleWithHelpers(directory, {
        minify: { syntax },
        deprecatedNamespaceObjectSetters: setters,
      });
      // Three wrappers have the role 4.
      expect(Array.from(helpersIn(text, 0), line => +line.split("\t")[2]).sort()).toEqual([1, 2, 3, 4, 4, 4, 5]);
    }
});

test.concurrent.skipIf(!hasTier).each([false, true])("namespaces of a bundle, with setters: %s", async setters => {
  using directory = scratch();
  const [source, exe, why] = ["bundle.mjs", "exe", "why"].map(directory.file);
  await Bun.write(source, await bundleWithHelpers(directory, { deprecatedNamespaceObjectSetters: setters }));
  const { out } = await run([process.execPath, source]);
  for (const BUN_STATIC_DOUBT of ["1", ""]) {
    expect(await build(source, exe, { BUN_STATIC_DOUBT, BUN_STATIC_EXPLAIN: why })).toMatchObject({ code: 0 });
    expect(await run([exe])).toMatchObject({ out, errors: "", code: 0 });
  }
  expect(await Bun.file(why).text()).toMatch(/^get\tof_namespace\S+\t\d+\t\d+\tslot/m);
});

test.concurrent.skipIf(!hasTier)("what is proven beside something unknown", async () => {
  const cases = {
    map: ["new Map([[1, { a: 1 }]]).get(1)", "slot"],
    awaited: ["(await Promise.all([{ b: 1, a: 1 }, (async () => ({ a: 1 }))()]))[1]", "slot"],
    generic: ["(same(process), same({ a: 1 }))", "slot"],
    secret: ["leak(Object.freeze({ a: 1 }))", "slot"],
    instance: ["(o => (o instanceof Map, o))(new (class { constructor() { this.a = 1; } }))", "slot"],
    tested: ["(o => (o instanceof Map, o instanceof Error, o))({ a: 1 })", "slot"],
    spread: ["{ ...same({ a: 1 }) }", "known"],
    escaped: ["leak({ a: 1 })", "kind"],
    proxy: ["new Proxy({ a: 1 }, {})", "unknown"],
  };
  const calls = Object.entries(cases).map(
    ([name, [code]]) => `function of_${name}(o) { return o.a; } of_${name}(${code});`,
  );
  const { explanation } = await solve(
    `function same(x) { return x; } function leak(x) { return (globalThis.kept = x); }\n${calls.join("\n")}`,
  );
  const found = [...explanation.matchAll(/^get\tof_(\w+)\S+\t\d+\t\d+\t(\w+)/gm)].map(match => match.slice(1));
  expect(found).toEqual(Object.entries(cases).map(([name, [, verdict]]) => [name, verdict]));
});

test.concurrent.skipIf(!hasTier).each([false, true])(
  "the helpers of the bundler, with minified syntax: %p",
  async syntax => {
    const files = {
      "/main.js": `import * as common from "/common.cjs"; import * as frozen from "/frozen.cjs"; import { change } from "/other.js";
      function of_common(o) { return o.a; } function of_module(o) { return o.a; } function of_frozen(o) { return o?.a; }
      change(); of_common(common.value); of_module(require("/module.mjs").value); of_frozen([frozen][0].added);`,
      "/other.js": `import * as frozen from "/frozen.cjs"; export const change = () => void ([frozen].at(0).added = process);`,
      "/common.cjs": `module.exports = { value: { a: 1 } };`,
      "/frozen.cjs": `module.exports = Object.freeze({ b: 1 });`,
      "/module.mjs": `export const value = { a: 1 };`,
    };
    const { outputs } = await Bun.build({ entrypoints: ["/main.js"], files, minify: { syntax }, target: "bun" });
    const { explanation } = await solve(await outputs[0].text());
    const found = [...explanation.matchAll(/^get\tof_\S+\t\d+\t\d+\t(\w+)/gm)].map(match => match[1]);
    expect(found).toEqual(["slot", "slot", "unknown"]);
  },
);

/** Of the solver that works in this directory. A zombie has no arguments. */
function pidOfSolver(directory: string) {
  for (const pid of readdirSync("/proc").filter(Number))
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--solve\0" + directory)) return +pid;
    } catch {}
}
/** Its solver never gets done, since nothing reads the explanation. */
async function stuckBuild({ file }: ReturnType<typeof scratch>) {
  const [source, exe, BUN_STATIC_EXPLAIN, TMPDIR] = ["main.mjs", "exe", "why", ""].map(file);
  await Bun.write(source, "console.log(process.pid)");
  await run(["mkfifo", BUN_STATIC_EXPLAIN]);
  const compiler = Bun.spawn([process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed"], {
    env: { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_STATIC_STATS: "1", BUN_STATIC_EXPLAIN, TMPDIR },
    stderr: Bun.file(file("errors")),
  });
  const errors = () => readFileSync(file("errors"), "utf8");
  while (compiler.exitCode === null && !errors().includes("reduced the parts")) await Bun.sleep(20);
  return { compiler, errors, solver: pidOfSolver(TMPDIR)! };
}
test.concurrent.skipIf(!hasTier).each(["SIGKILL", "SIGSEGV"])("a solver that gets %s fails the build", async signal => {
  using directory = scratch();
  const { compiler, errors, solver } = await stuckBuild(directory);
  process.kill(solver, signal);
  expect(await compiler.exited).toBe(1);
  expect(errors()).toMatch(/^error: the solver has (been ended by SIG|exited).*--without solver/m);
  expect(await Bun.file(directory.file("exe")).exists()).toBe(false);
});
test.concurrent.skipIf(!hasTier)("the solver ends with the compiler", async () => {
  using directory = scratch();
  const { compiler, solver } = await stuckBuild(directory);
  expect(solver).toBeNumber();
  compiler.kill("SIGKILL");
  for (let tries = 500; tries-- && pidOfSolver(directory.file(""));) await Bun.sleep(20);
  const orphan = pidOfSolver(directory.file(""));
  if (orphan) process.kill(orphan, "SIGKILL");
  expect(orphan).toBeUndefined();
});
test.concurrent.skipIf(!hasTier).each([
  ["1", "needs more than 1 MB"],
  ["1G", "needs a number of megabytes"],
])("BUN_STATIC_SOLVER_MB=%s", async (BUN_STATIC_SOLVER_MB, why) => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(source, "// @bun\nconsole.log(process.pid)");
  const errors = expect.stringContaining("error: the solver " + why);
  expect(await build(source, exe, { BUN_STATIC_SOLVER_MB })).toMatchObject({ errors, code: 1 });
  expect(await build(source, exe, { BUN_STATIC_SOLVER_MB }, "--without", "solver")).toMatchObject({ code: 0 });
});

test.concurrent.skipIf(!hasTier || isASAN)("a limit of address space", async () => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(source, "// @bun\nconsole.log(process.argv.length)");
  const command = [
    process.execPath,
    `${import.meta.dir}/../cli.ts`,
    source,
    "-o",
    exe,
    "--sealed",
    "--without",
    "inference",
  ];
  const { errors, code } = await run(["/bin/sh", "-c", 'ulimit -v 16000000 && exec "$@"', "sh", ...command], {}, 600);
  expect(code, errors).toBe(0);
  expect(await run([exe])).toEqual({ out: "2\n", errors: "", code: 0 });
});

const CIRCLES: Record<string, string> = {
  "a getter": `const o = {};
    Object.defineProperty(o, "p", { get: Object.values.bind(null, o) });
    console.log(o.p.length);`,
  "the objects that it makes": `const o = {};
    o.toJSON = Object.create.bind(null, o, {});
    console.log(JSON.stringify(o));`,
  "a protocol": `function f() {}
    Object.defineProperty(f, Symbol.hasInstance, { value: f.bind });
    console.log(typeof f.bind(null));`,
  // The detour lets the bound function escape only when its site has no budget left.
  "the name of what it binds": `const o = {}, f = g => g(), get = Object.values.bind(null, o);
    Object.defineProperty(o, "p", { get }), Object.defineProperty(f, "name", { get });
    [f.bind(null, () => "reached")]${".map(x => x)".repeat(20)}.forEach(bound => console.log(new Proxy(bound, {})()));`,
};
test.concurrent.skipIf(!hasTier).each(Object.keys(CIRCLES))(
  "a built-in that gets back to itself through %s",
  async name => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(source, "// @bun\n" + CIRCLES[name]);
    const { errors, code } = await build(source, exe, { BUN_STATIC_DOUBT: "1", BUN_STATIC_SOLVER_MB: "1000" });
    expect(code, errors).toBe(0);
    expect(await run([exe])).toEqual({ out: (await run([process.execPath, source])).out, errors: "", code: 0 });
  },
);

const repeat = (count: number, line: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => line(n)).join("\n");
const PROGRAMS: Record<string, (size: number) => string> = {
  "one list of everything": size =>
    `const all = []; ${repeat(size, n => `all.push({ k${n}: 1, f() {} }); all.forEach(o => o.f(o.k${n}));`)}`,
  "a chain of calls": size =>
    `${repeat(size, n => `function f${n}(x) { return f${n + 1}(f${n + 1}([x])); }`)} function f${size}(x) { return x; } globalThis.f = f0;`,
  "a chain of spreads": size =>
    `globalThis.f = () => { const o0 = {}; ${repeat(size, n => `const o${n + 1} = { ...o${n}, k${n}: 1 };`)} };`,
  "a chain of classes": size =>
    `class C0 { m() {} } ${repeat(size, n => `class C${n + 1} extends C${n} {} globalThis.f = () => void C${n + 1}.prototype.k${n};`)}`,
  "one function with a handler": size =>
    `globalThis.f = x => { try { ${repeat(size, n => `let v${n} = x(); if (x()) v${n} = x() ? 1 : "s"; x(v${n});`)} } catch { x(); } };`,
};
test.concurrent.skipIf(!hasTier).each(Object.keys(PROGRAMS))("the work is linear for %s", async name => {
  const work: number[] = [];
  // More code gives the solver a larger budget for contexts, which it spends unevenly. That shows in a short chain.
  // The function with a handler uses none of it, so it has to be long enough that the library gets all that it can use.
  const least = { "a chain of calls": 2400, "one function with a handler": 4800 }[name] ?? 600;
  for (const size of [least, 2 * least, 4 * least]) work.push((await solve(PROGRAMS[name](size))).work);
  expect((work[2] - work[1]) / (work[1] - work[0]), `${work}`).toBeLessThan(2.5);
});
