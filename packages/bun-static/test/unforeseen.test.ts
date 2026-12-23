// What a build cannot foresee has to work as in Bun, or else be reported.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Files = Record<string, string>;
/** The first file is the entry. */
async function outcomes(files: Files, flags: string[]) {
  using directory = tempDir("static-unforeseen", files);
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({
      cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
      cwd: `${directory}`,
      stderr: "pipe",
      env: bunEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const [entry] = Object.keys(files);
  const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", ...flags);
  expect(build).toMatchObject({ exitCode: 0 });
  return { build, expected: await run(bunExe(), entry), actual: await run("./program") };
}
function agrees(name: string, modes: string[][], files: Files) {
  for (const flags of modes)
    test(`${name} ${flags.join(" ")}`, async () => {
      const { expected, actual } = await outcomes(files, flags);
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      expect(actual).toEqual(expected);
    });
}
const [USUAL, OPEN, PARTS] = [[], ["--without", "closed"], ["--without", "inference"]];
const [SEALED, PREBUILT] = [["--sealed"], ["--sealed", "--without", "linker"]];
/** What follows this runs at run time. */
const LATE = `const late = value => process.argv[9] ?? value; console.log(late("start"));`;
const esm = (text: string) => ({ "main.mjs": text });
const cjs = (text: string) => ({ "main.cjs": text });
const lazy = (files: Files) => ({ "main.mjs": `import("./${Object.keys(files)[0]}");`, ...files });
const group = describe.concurrent.skipIf(!hasTier);

group("calls", () => {
  agrees(
    "deep tail calls",
    [SEALED, [...SEALED, "--check"], [...SEALED, "--with", "records"]],
    esm(`${LATE}
    const N = late(5e6);
    const even = n => (n ? odd(n - 1) : true), odd = n => (n ? even(n - 1) : false);
    function fold(n, state) { return n ? fold(n - 1, { sum: state.sum + 1 }) : state.sum; }
    function pairs(n, [a, b]) { return n ? pairs(n - 1, [b, a]) : a; }
    function local(n, sum) { const list = [n, n]; list.push(1); return n ? local(n - 1, sum + list.length) : sum; }
    class Machine { steps = 0; a(n) { return this.steps++, n ? this.b(n - 1) : this.steps; } b(n) { return this.a(n); } }
    const count = (n, then) => (n ? count(n - 1, sum => then(sum + 1)) : then(0));
    const table = [(n, o) => (n ? table[n & 1](n - 1, { n }) : o.n), (n, o) => table[0](n, o)];
    console.log(even(N), fold(N, { sum: 0 }), pairs(N, [1, 2]), local(N, 0), new Machine().a(N), count(N, x => x), table[0](N));`),
  );
  agrees(
    "tail calls through a thunk",
    [PARTS, SEALED],
    esm(`${LATE}
    function down(n) { return n ? force(() => down(n - 1)) : "end"; }
    function force(f) { return f(); }
    console.log(down(late(5e6)));`),
  );
  agrees(
    "tail calls with owned arguments",
    [SEALED, [...SEALED, "--check"]],
    esm(`${LATE}
    function nest(n, s) { return n ? pass(n - 1, { inner: { sum: s.inner.sum + 1 }, list: [n] }) : s; }
    function pass(n, s) { if (n % 5e5 === 0) Bun.gc(true); return nest(n, s); }
    function turn(n, a, b, c, d, e) { return n ? wide(n - 1, b, c, d, e, [a[0] + 1]) : a[0] + e[0]; }
    function wide(n, a, b, c, d, e) { return turn(n, a, b, c, d, e); }
    console.log(nest(late(3e6), { inner: { sum: 0 } }), turn(late(3e6), [1], [2], [3], [4], [5]));`),
  );
  agrees(
    "tail calls that never return",
    [USUAL, OPEN],
    esm(`${LATE}
    function ping(n) { if (n > 1e7) throw new Error("done"); return pong(n + 1); }
    function pong(n) { return ping(n + 1); }
    try { ping(0); } catch (error) { console.log(error.message); }`),
  );
  agrees(
    "the longest list of arguments shrinks with the depth",
    [PARTS],
    esm(`${LATE}
    const list = new Array(1e6).fill(0), callees = [() => 0, (...all) => all.length];
    const dive = n => (n ? dive(n - 1) + 1 : callees[late(1)].apply(null, list));
    try { dive(20000); } catch (error) { console.log(error.name); }`),
  );
  agrees(
    "a method named apply",
    [USUAL, OPEN],
    esm(`${LATE}
    const plugin = { apply(_, list) { list.push(3); } };
    function run(...list) { plugin.apply(null, list); return list.length; }
    console.log(run(1, 2));`),
  );
  agrees(
    "yield* of a finished generator",
    [USUAL],
    esm(`${LATE}
    function* inner() { return 1; }
    function* outer(g) { console.log(yield* g, yield* g); }
    outer(inner()).next();`),
  );
  agrees(
    "a generator keeps its parameters",
    [USUAL, PARTS, SEALED],
    esm(`${LATE}
    const refs = [], tick = () => new Promise(resolve => setImmediate(resolve));
    function* watch(target) { refs.push(new WeakRef(target)); yield; }
    const transpiled = target => (function* () { refs.push(new WeakRef(target)); yield; })();
    const all = Array.from({ length: 50 }, (_, n) => (n % 2 ? watch : transpiled)({ n }));
    for (const g of all) g.next();
    await tick(), Bun.gc(true), await tick();
    console.log(refs.filter(ref => ref.deref()).length, all.map(g => g.next().done).length);`),
  );
  agrees(
    "an async function from a string",
    [USUAL],
    esm(`
    const AsyncFunction = (async () => {}).constructor, state = { n: 0 };
    new AsyncFunction("state", "await 1; state.n++")(state);
    setImmediate(() => console.log(state.n));`),
  );
});

group("scopes", () => {
  agrees(
    "the last of two functions",
    [USUAL, PARTS],
    esm(`${LATE}
    console.log((function (f) { function f() { return typeof f; } const first = f(); var f = 0; function f() { return 2; } return first; })());`),
  );
  agrees("with, and a variable named Symbol", [USUAL], cjs(`with ({ b: 1 }) console.log(b, Symbol); var Symbol = 0;`));
  agrees(
    "with, and a var as the body of a loop",
    [USUAL, SEALED],
    cjs(`
    (function () {
      with ({ b: 1 }) for (const q of [1]) var { p: { c = 2, x: b } } = { p: { x: q } };
      console.log(c, b);
    })();`),
  );
  agrees(
    "eval hides a built-in",
    [USUAL, PARTS],
    cjs(`${LATE}
    function run(text) { eval(text); return [escape("a b"), new Event("e").type, Math.PI]; }
    console.log(run(late("var escape = s => s; function Event() {} var Math = { PI: 3 }")), run("0"));`),
  );
  agrees(
    "eval calls a function that uses its variable",
    [USUAL, PARTS],
    cjs(`${LATE}
    function run(text) { const show = () => console.log(typeof x, typeof f); eval(text); console.log(x, f()); }
    run(late("var x = 1; function f() { return x; } show(); x++"));`),
  );
  agrees(
    "eval outside of a block keeps its variables",
    [USUAL, PARTS],
    cjs(`${LATE}
    var a = 1;
    ["var a = 5; a"].forEach(text => console.log(eval(text)));
    (function (b = eval(late("var a = 7"))) {})();
    console.log(a);`),
  );
  agrees("eval in a field", [USUAL], cjs(`${LATE} console.log(new (class { a = eval(late("var b = 1; b")); })().a);`));
  test("a declaration that the code around cannot see", async () => {
    const { actual } = await outcomes(
      cjs(`${LATE} (function () { eval(late("var ") + "JSON = 1"); console.log(typeof JSON); })();`),
      USUAL,
    );
    expect(actual.stderr).toContain("does not see the variable JSON");
  });
});

group("built-ins", () => {
  for (const evaluate of ["eval", "(0, eval)", `require("vm").runInThisContext`])
    agrees(`additions by ${evaluate}`, [USUAL, PARTS], {
      "main.cjs": `${evaluate}(require("fs").readFileSync("more.txt", "utf8"));
        console.log(typeof "".shout, [1, 2].total(), Math.twice(2), new Map([[1, 2]]).first());`,
      "more.txt": `var version = 1;
        Array.prototype.total = function () { return this.reduce((a, b) => a + b); };
        String.prototype.shout = function () {};
        Math.twice = x => 2 * x;
        Object.defineProperty(Map.prototype, "first", { value() { return this.get(1); } });`,
    });
  test("a replacement that static code cannot see", async () => {
    const { actual } = await outcomes(
      cjs(`${LATE} eval("var a; Array.prototype." + late("at") + " = () => 0"); console.log([1].at(0));`),
      USUAL,
    );
    expect(actual.stderr).toContain("Array.prototype.at");
  });
  agrees(
    "an addition by a path",
    [USUAL],
    cjs(`${LATE}
    function define(path, f) {
      for (var keys = path.split("."), o = Function("return this")(); keys.length > 1; ) o = o[keys.shift()];
      o[keys[0]] = f;
    }
    define("Array.prototype.last", function () { return this[this.length - 1]; });
    console.log([1, 2].last());`),
  );
  for (const make of ["[].keys()", "new Map().keys()", `"".matchAll(/a/g)`, "[].keys().drop(1)"])
    agrees(
      `an early addition to ${make}`,
      [USUAL],
      esm(`Object.getPrototypeOf(${make}).extra = 1; ${LATE} console.log(${make}.extra);`),
    );
  agrees(
    "a late addition to iterators",
    [USUAL],
    esm(`const P = Object.getPrototypeOf([].keys()); ${LATE} P.extra = 1; console.log([].keys().extra);`),
  );
  agrees(
    "a computed replacement of next",
    [USUAL],
    esm(`${LATE}
    let calls = 0;
    function wrap(iterator, key) { const P = iterator.__proto__, old = P[key]; P[key] = function () { return calls++, old.call(this); }; }
    wrap([].keys(), late("next"));
    for (const _ of [1]);
    console.log(calls);`),
  );
  agrees(
    "a late addition to async iterators",
    [USUAL],
    esm(`
    const P = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}.prototype));
    async function* g() {}
    ${LATE} P.extra = 1; console.log(g().extra);`),
  );
  agrees(
    "a computed key that is prototype",
    [USUAL],
    esm(`function F() {} ${LATE} const key = late("prototype"); F[key] = { a: 1 }; console.log(new F().a);`),
  );
  test("such a key that the source does not spell", async () => {
    const { actual } = await outcomes(
      esm(`function F() {} ${LATE} const key = late("proto") + "type"; F[key] = { a: 1 }; console.log(new F().a);`),
      USUAL,
    );
    expect(actual).toMatchObject({ stderr: expect.stringContaining("TypeError"), exitCode: 1 });
  });
  agrees(
    "the own names of an error",
    [USUAL],
    esm(`${LATE} console.log(Object.getOwnPropertyNames(new Error("m")).includes("stack"));`),
  );
  test("heapStats", async () => {
    const { build, expected, actual } = await outcomes(
      esm(`import { heapStats } from "bun:jsc"; ${LATE}
      const all = Array.from({ length: 1e6 }, (_, n) => ({ n }));
      Bun.gc(true);
      console.log(heapStats().heapSize > 8e6, all.at(late(-1)));`),
      USUAL,
    );
    expect(build.stderr).toContain("leave out the objects");
    expect(actual).toEqual(expected);
  });
  test("import defer", async () => {
    const { build } = await outcomes(
      { "main.mjs": `import defer * as a from "./a.mjs"; console.log(a.x);`, "a.mjs": "export const x = 1;" },
      USUAL,
    );
    expect(build.stderr).toContain("import defer runs");
  });
});

group("declarations that the build evaluates", () => {
  agrees(
    "a var that is read early",
    [PREBUILT],
    lazy({
      "a.mjs": `import "./b.mjs"; export var n = [1, 2].length; console.log(n);`,
      "b.mjs": `import { n } from "./a.mjs"; console.log(n);`,
    }),
  );
  agrees("a cycle with two entries", [PREBUILT], {
    "main.mjs": `import(process.argv[9] ? "./b.mjs" : "./a.mjs").then(async () =>
      console.log((await import("./a.mjs")).seen, (await import("./b.mjs")).seen));`,
    "a.mjs": `import { b } from "./b.mjs"; export var a = {}; export var seen = typeof b;`,
    "b.mjs": `import { a } from "./a.mjs"; export var b = {}; export var seen = typeof a;`,
  });
  agrees(
    "polyfills",
    [PREBUILT],
    lazy({
      "a.mjs": `import "./polyfills.cjs"; import * as all from "./b.mjs"; console.log({ ...all });`,
      "polyfills.cjs": `
      Array.prototype.last = function () {};
      Map.prototype.toJSON = function () { return [...this]; };
      (function (root) {
        function define(o, key, value) { o[key] = value; }
        define(root.Symbol, "observable", Symbol("o"));
        define(root, "structuredClone", () => "replaced");
        define(Promise, "defer", () => 1);
      })(globalThis);`,
      "b.mjs": `
      export const a = typeof [].last;
      export const b = JSON.stringify(new Map([[1, 2]]));
      export const d = Symbol.observable ?? "@@observable";
      export const e = structuredClone(1);
      export const f = "defer" in Promise;`,
    }),
  );
  agrees(
    "what is handed to a callback",
    [PREBUILT],
    lazy({
      "start.mjs": `import("./load.mjs").then(({ load }) => (load(), import("./a.mjs")));`,
      "a.mjs": `import { store, other } from "./store.mjs";
      export const color = store.settings().get("color");
      export const size = other.size();
      console.log(color, size);`,
      "load.mjs": `import { store, other } from "./store.mjs";
      export const load = () => (store.update(map => map.set("color", process.argv.length)),
        other.change(list => list.push(process.argv.length)));`,
      "store.mjs": `class Store { #map = new Map(); update(f) { f(this.#map); } settings() { return this.#map; } }
      export const store = new Store();
      const make = list => ({ change: f => void f(list), size: () => list.length });
      export const other = make([]);`,
    }),
  );
});
