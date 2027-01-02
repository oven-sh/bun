// What a build cannot foresee has to work as in Bun, or else be reported.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Files = Record<string, string>;
/** The first file is the entry. */
async function outcomes(files: Files, flags: string[], env = {}) {
  using directory = tempDir("static-unforeseen", files);
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({
      cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
      cwd: `${directory}`,
      stderr: "pipe",
      env: { ...bunEnv, ...env },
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
function staysClosed(name: string, files: Files) {
  test(`${name} stays closed`, async () => {
    const { build, expected, actual } = await outcomes(files, []);
    expect(build.stdout).not.toContain("dynamic");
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
    "tail calls of unknown callees with nested arguments",
    [SEALED],
    esm(`${LATE}
    const N = late(3e6);
    const o = { step(n, list, box) { return n ? o.step.call(null, n - 1, [list[0] + 1], box) : list[0] + box.n; } };
    function first(n, a) { const local = { n }; return n ? second(n - 1, { local }, () => local.n) : a; }
    function second(n, a, f) { return table[late(0)](n, a.local.n + f()); }
    const table = [first, second];
    console.log(o.step(N, [0], { n: 1 }), first(N, 0));`),
  );
  agrees(
    "tail calls that pass a new closure each",
    [USUAL, OPEN, PARTS, SEALED],
    esm(`${LATE}
    function self(n, f) { const sum = f() + 1; return n ? self(n - 1, () => sum) : sum; }
    function ping(n, f) { const sum = f() + 1; return n ? pong(n - 1, () => sum) : sum; }
    function pong(n, f) { const sum = f() + 1; return ping(n, () => sum); }
    console.log(self(late(5e6), () => 0), ping(late(5e6), () => 0));`),
  );
  agrees(
    "tail calls with a closure inside of an argument",
    [SEALED],
    esm(`${LATE}
    const first = (n, text) => { const size = text.length; return n ? second(n - 1, { f: () => size }) : { box: { size } }; };
    function second(n, o) { const size = o.f(); return n < 0 ? { box: { size } } : first(n, "k" + size); }
    console.log(first(late(3e6), "").box.size);`),
  );
  agrees(
    "tail calls of a method with the name of a built-in one",
    [SEALED],
    esm(`${LATE}
    globalThis.queue = { map: n => step(n) };
    function use(n, box, to) {
      let sum = 0;
      for (let k = 0; k < 2; k++) sum += box.inner.n;
      return sum < 0 ? use(1, box, to) + 1 : n ? to.map(n - 1) : sum;
    }
    function step(n) { const inner = { n }; return use(n, { inner }, globalThis.queue); }
    for (let n = 0; n < 1e5; n++) step(0);
    console.log(step(late(3e6)));`),
  );
  agrees(
    "tail calls while recording",
    [
      [...PARTS, "--record", "profile"],
      [...SEALED, "--record", "profile"],
    ],
    esm(`${LATE}
    const even = n => (n ? odd(n - 1) : true), odd = n => (n ? even(n - 1) : false);
    const o = { a(n) { return n < 1 || this.b(n - 1); }, b(n) { return n && this.a(n - 1); } };
    console.log(even(late(3e6)), o.a(late(3e6)));`),
  );
  agrees(
    "endless recursion through a tail call",
    [PARTS, SEALED],
    esm(`${LATE}
    const steps = [n => (n ? run(n - 1) + 1 : 0), n => (n ? run(n - 1) * 1 : 0)];
    function run(n) { return steps[n & 1](n); }
    for (let n = 0; n < 1e4; n++) run(20);
    try { run(late(-1)); } catch (error) { console.log(error.name); }`),
  );
  agrees(
    "a sloppy this that is first asked for its class",
    [USUAL, PARTS, SEALED],
    cjs(`${LATE}
    const Box = [Boolean, Number][late(0)];
    function show() { console.log(this instanceof Box, this.valueOf(), typeof this); }
    function Plugin() { if (this instanceof Plugin) return; this.installed = 1; }
    show.call(false), Plugin(), console.log(globalThis.installed);`),
  );
  agrees(
    "this in a callback of super",
    [USUAL],
    esm(`
    class A { constructor(f) { try { f(); } catch (error) { console.log(error.name); } this.f = f; } }
    class B extends A { x = 1; constructor() { super(() => this.x); } }
    ${LATE} console.log(new B().f());`),
  );
  agrees(
    "the jobs of a thenable that gives a promise",
    [USUAL, OPEN, PARTS, SEALED],
    esm(`${LATE}
    const uses = [async x => void (await x), x => Promise.resolve(x), x => (async function* () { yield x; })().next()];
    for (const use of uses) {
      let jobs = 0;
      const count = () => { if (jobs++ < 20) Promise.resolve().then(count); };
      count();
      use({ then(resolve) { resolve(Promise.resolve(1)); } }).then(() => console.log(jobs));
      await new Promise(resolve => setTimeout(resolve));
    }`),
  );
  agrees(
    "a thenable that another gives is asked in the context of the await",
    [USUAL, OPEN, SEALED],
    esm(`import { AsyncLocalStorage } from "node:async_hooks"; ${LATE}
    const storage = new AsyncLocalStorage(), query = { then(resolve) { resolve(storage.getStore()); } };
    const ask = async () => await { then(resolve) { storage.run("pool", resolve, query); } };
    console.log(await storage.run("request", ask), await ask());`),
  );
  agrees(
    "the jobs of an engine's promise from a thenable or finally",
    [USUAL, PARTS],
    esm(`${LATE}
    const wait = (0, eval)(late("/* bun:jsc */ async n => { while (n--) await 0; }"));
    for (const use of [async () => void (await { then(resolve) { resolve(wait(3)); } }), () => Promise.resolve().finally(() => wait(0))]) {
      let jobs = 0;
      const count = () => { if (jobs++ < 20) Promise.resolve().then(count); };
      count(), use().then(() => console.log(jobs));
      await new Promise(resolve => setTimeout(resolve));
    }`),
  );
  staysClosed(
    "a minified test for new",
    cjs(
      `${LATE} function Box(v) { if (this instanceof Box == !1) return new Box(v); this.v = v; } console.log(Box(1).v);`,
    ),
  );
  test("the audit follows an iterator in the frame of a coroutine", async () => {
    const program = esm(`${LATE}
    async function f(p) { const [a, b = await 1, ...c] = await p, [d, e] = await p; return [a, b, c, d, e]; }
    for (let n = 0; n < 1000; n++) await f([n, undefined, 3]);`);
    const { expected, actual } = await outcomes(program, PARTS, { BUN_STATIC_AUDIT: "1" });
    expect(actual).toEqual(expected);
  });
  test("tail calls with a closure that only a profile leads round", async () => {
    using profiles = tempDir("static-profiles", {});
    const program = esm(`${LATE}
    function f(n) { return n > 0 ? all.g(n - 1, () => n) : false; }
    function g(n) { return n > 0 ? f(n - 1, () => n) : false; }
    const all = { f, g };
    for (let n = 0; n < 3000; n++) f(3);
    console.log(f(+process.env.ROUNDS));`);
    await outcomes(program, [...PARTS, "--record", join(profiles, "profile")], { ROUNDS: "300" });
    const { expected, actual } = await outcomes(program, [...PARTS, "--profile", join(profiles, "profile")], {
      ROUNDS: "3e6",
    });
    expect(actual).toEqual(expected);
  });
  const busy = (x: string) =>
    Array.from({ length: 40 }, (_, n) => `s = (s * ${n + 3} + (${x} % ${n + 7})) % 1009;`).join("");
  agrees(
    "tail calls that pass a record on from the end of a ring",
    [[...SEALED, "--with", "records"]],
    esm(`${LATE}
    function burn(n) { return n ? burn(n - 1) + 1 : 0; }
    function ping(n) { return n ? pong(n - 1) : finish(n); }
    function pong(n) { return ping(n); }
    function finish(n) { let s = n; ${busy("n")} return first({ x: n + 1.5, y: s + 2.5, z: 3 * n, w: s }, n); }
    function first(p, n) { let s = burn(900); ${busy("p.x")} return n > 5 ? first(p, n - 1) + 1 : second(p, s); }
    function second(p, s) { s += burn(900); ${busy("p.y")} return s < 0 ? second(p, 1) + 1 : last(s + p.x + p.z + p.w); }
    function last(s) { return s; }
    for (let n = 0; n < 5e3; n++) ping(n & 3);
    console.log(new Set(Array.from({ length: 600 }, (_, n) => ping(6e5 + n))));`),
  );
  const many = Array.from({ length: 40 }, (_, n) => "a" + n);
  agrees(
    "tail calls with many arguments",
    [SEALED],
    esm(`${LATE}
    function ping(n, ${many}) { return n ? pong(n - 1, ${many.slice(1)}, [n]) : a0; }
    function pong(n, ${many}) { return ping(n, ${many}); }
    console.log(ping(late(1e6)));`),
  );
  agrees(
    "a transfer through bind or apply",
    [OPEN, PARTS],
    esm(`${LATE}
    import { Worker } from "node:worker_threads";
    const worker = new Worker("require('node:worker_threads').parentPort.on('message', () => {})", { eval: true });
    for (const post of [worker.postMessage.bind(worker), (...args) => worker.postMessage.apply(worker, args)]) {
      const buffer = new ArrayBuffer(5);
      post({ buffer }, [buffer]);
      console.log(buffer.byteLength);
    }
    worker.terminate();`),
  );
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
  agrees(
    "an async function that a helper makes from a string",
    [USUAL],
    esm(`
    const AsyncFunction = (async () => {}).constructor, state = { n: 0 };
    function run(text) { new AsyncFunction("state", text)(state); }
    run("await 1; state.n++");
    setImmediate(() => console.log(state.n));`),
  );
});

group("scopes", () => {
  agrees(
    "a strict eval inside of with",
    [USUAL, SEALED],
    cjs(`${LATE}
    function run(scope, text) {
      with (scope) return (function () { "use strict"; let own = 4; return [eval(text), own, scope.a]; }).call(7);
    }
    for (const text of ["a + own", "a++, own++", "var a = 3; a", "typeof this + a", "f()", "undeclared = a", "1"])
      try { console.log(run({ a: 1, own: 0, f() { return this.a; } }, late(text))); } catch (error) { console.log(error.name); }`),
  );
  agrees(
    "a strict eval inside of with, before super or as a member",
    [USUAL],
    cjs(`${LATE}
    with ({ a: 1 }) new (class extends Object { constructor(a) { console.log(eval(late("a + 1"))); super(); } })(5);
    with ({ eval: () => "member" }) (function () { "use strict"; console.log(eval(late("1"))); })();`),
  );
  staysClosed("a namespace that is passed to a file that describes other objects", {
    "main.mjs": `import * as all from "./all.mjs"; import { names, first } from "./tools.mjs"; ${LATE} console.log(names(all), first([1]));`,
    "all.mjs": `export function f() {}`,
    "tools.mjs": `export const names = o => Object.keys(o), first = o => Object.getOwnPropertyDescriptor(o, 0).value;`,
  });
  for (const [name, tools] of Object.entries({
    "a trap": `const look = (o, key) => Reflect.getOwnPropertyDescriptor(o, key);
    export default o => Object.keys(new Proxy(o, { getOwnPropertyDescriptor: look }));`,
    "an assigned trap": `const handler = {};
    handler.getOwnPropertyDescriptor = (o, key) => Reflect.getOwnPropertyDescriptor(o, key);
    export default o => Object.keys(new Proxy(o, handler));`,
    "the same object": `export default o => !Object.defineProperty(o, "f", Object.getOwnPropertyDescriptor(o, "f"));`,
  }))
    agrees(`a descriptor of a namespace for ${name}`, [PARTS], {
      "main.mjs": `import * as all from "./all.mjs"; import use from "./tools.mjs"; ${LATE} console.log(use(all));`,
      "all.mjs": `export function f() {}`,
      "tools.mjs": tools,
    });
  agrees(
    "eval in the head of a switch",
    [USUAL],
    cjs(`${LATE}
    (function () {
      switch (eval(late("var a = 2; 1"))) { case 1: let a = 3; console.log(a++, a); }
      console.log(eval(late("a")));
    })();`),
  );
  agrees(
    "eval declares the name of a parameter",
    [USUAL],
    cjs(`${LATE}
    (function (a = 1, f = () => a) { eval(late("var a = 5")); console.log(a++, a, f()); })();
    (function (a, b = 1) { var a; eval(late("var a")); console.log(a); })(3);`),
  );
  agrees(
    "eval in an arrow without braces",
    [USUAL],
    cjs(`${LATE}
    var a = 1;
    const f = text => (eval(text), a);
    console.log(f(late("var a = 2")), a);`),
  );
  agrees(
    "the column of a missing variable in text",
    [PARTS],
    esm(`${LATE}
    for (const text of ["return 1 + missing.x", "missing(1)", "early; let early", "'use strict'; missing = 1"])
      try { Function(late(text))(); } catch (error) { console.log(error.message, error.line, error.column); }`),
  );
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
  agrees(
    "Array.from goes by the length of arguments",
    [USUAL, OPEN, PARTS, SEALED],
    cjs(`${LATE}
    function grows() { return Array.from(arguments, x => (arguments[3] = x)); }
    function shrinks() { return Array.from(arguments, () => (arguments.length = 1)); }
    console.log(grows(1, 2, 3), shrinks(1, 2, 3));`),
  );
  agrees(
    "a match has its own properties",
    [USUAL, PARTS],
    esm(`${LATE}
    for (const key of ["groups", "indices", "index", "input"])
      Object.defineProperty(Array.prototype, key, { get: () => "inherited", set() {} });
    for (const match of [/(?<a>b)/d.exec(late("ab")), /b/d.exec(late("ab"))])
      console.log(Object.keys(match), Object.keys(match.indices), match.index, match.groups?.a);`),
  );
  agrees(
    "graphemes are new each time",
    [USUAL, PARTS],
    esm(`${LATE}
    const all = new Intl.Segmenter().segment(late("ab"));
    for (const item of all) item.index += 10;
    console.log(JSON.stringify([...all]), all.containing(0) === all.containing(0));`),
  );
  agrees(
    "words are new each time",
    [PARTS],
    esm(`${LATE}
    const all = new Intl.Segmenter("en", { granularity: "word" }).segment(late("ab c"));
    for (const item of all) item.index += 10;
    console.log(JSON.stringify([...all]), all.containing(0) === all.containing(0));`),
  );
  agrees("a shared element of 64 bits is read and written at once", [USUAL, SEALED], {
    "main.mjs": `import { Worker } from "node:worker_threads"; import { once } from "node:events";
    const cells = new BigInt64Array(new SharedArrayBuffer(16));
    const worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: cells.buffer });
    await once(worker, "message");
    let torn = 0;
    for (let n = 0; n < 3e5; n++) { const x = cells[0]; torn += x !== 0n && x !== -1n; }
    Atomics.store(cells, 1, 1n), console.log(torn);`,
    "worker.mjs": `import { parentPort, workerData } from "node:worker_threads";
    const cells = new BigInt64Array(workerData);
    parentPort.postMessage(0);
    while (!Atomics.load(cells, 1)) (cells[0] = -1n), Atomics.store(cells, 0, 0n);`,
  });
  for (const [mode, format] of Object.entries({ strict: esm, sloppy: cjs }))
    agrees(
      `a ${mode} store finds what has been defined under an unknown key`,
      [USUAL],
      format(`
    class A { kept = 0; get x() { return this.kept; } set x(value) { this.kept = value; } get y() { return 7; } }
    Object.defineProperty(A.prototype, "z", { value: 8 });
    ${LATE}
    const attempt = f => { try { f(); } catch (error) { console.log(error.name); } };
    for (const key of JSON.parse(late('["x", "y", "z", "other"]')))
      for (const d of [{ value: 1, writable: true }, { value: 1 }, { get: () => 5, set: value => console.log(value) }]) {
        const a = Object.defineProperty(new A(), key, d);
        attempt(() => (a.x = 2)), attempt(() => (a.y = 3)), attempt(() => (a.z = 4));
        console.log(a.x, a.y, a.z, a.kept);
      }`),
    );
  agrees(
    "additions by a method that a script gives",
    [USUAL, PARTS],
    cjs(`${LATE}
    const plugin = require("vm").runInThisContext(late("({ install() { Array.prototype.la") + "st = () => 1; } })");
    plugin.install();
    console.log(typeof [].last);`),
  );
  agrees(
    "additions by any function of a script, at any time",
    [USUAL, PARTS],
    cjs(`${LATE}
    const plugin = {}, text = "e => { const P = Ar|ray.proto|type; e.add = (n, done) => { P.la|st = () => n; done?.(); };" +
      "e.drop = () => delete P.la|st; e.later = done => setTimeout(() => { Str|ing.proto|type.lo|ud = () => 3; done(); }); }";
    new (require("vm").Script)(late(text).replaceAll("|", "")).runInThisContext()(plugin);
    const show = () => console.log([].last?.(), "".loud?.());
    show(), plugin.add(1, show), plugin.add(2), show(), plugin.drop(), show(), plugin.later(show);`),
  );
  agrees(
    "the program's own changes are none of a script",
    [USUAL, SEALED],
    cjs(`${LATE}
    const vm = require("vm"), { now } = Date;
    const cross = new vm.Script(late("Date.now = Math.other = () => 1")).runInNewContext();
    (Date.now = () => 5), (Math.own = 1), cross(), (Date.now = now), cross();
    console.log(Math.own, Math.other);`),
  );
  agrees(
    "delete of an optional chain",
    [USUAL, PARTS],
    cjs(`${LATE}
    const frozen = Object.freeze({ a: 1 });
    console.log(delete "b"?.length, delete frozen?.a, delete late(undefined)?.a, delete { a: 1 }?.a);`),
  );
  agrees(
    "Error.call(this) || this",
    [USUAL],
    cjs(`
    function Kept(text) { var self = Error.call(this, text) || this; Object.setPrototypeOf(self, Kept.prototype); return self; }
    function Lost(text) { return Error.call(this, text) || this; }
    Kept.prototype = Object.create(Error.prototype);
    Lost.prototype = Object.create(Error.prototype);
    ${LATE}
    for (const error of [new Kept("a"), new Lost("b")]) console.log(error instanceof Kept, error instanceof Lost, error.message);`),
  );
  agrees(
    "an inherited stack",
    [USUAL, PARTS],
    esm(`class Custom extends Error { get stack() { return "inherited"; } } ${LATE}
    console.log(new Custom("m").stack === "inherited");`),
  );
  agrees(
    "a deleted stack",
    [OPEN, PARTS],
    esm(`${LATE}
    const error = new Error("m");
    delete error.stack;
    console.log("stack" in error, "stack" in Error.prototype, "stack" in new Error("m"));`),
  );
  agrees(
    "additions by a script or by a function of text",
    [USUAL, PARTS],
    cjs(`${LATE}
    const vm = require("node:vm");
    new vm.Script(late("Array.prototype.la") + "st = function () { return this[this.length - 1]; }").runInThisContext();
    vm.compileFunction(late("Math.tw") + "ice = x => 2 * x")();
    console.log([1, 2].last(), Math.twice(2));`),
  );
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
  agrees(
    "such a key that the source does not spell",
    [USUAL],
    esm(`function F() {} ${LATE}
    F[late("proto") + "type"] = { a: 1 };
    console.log(new F().a);`),
  );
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
      console.log(heapStats().heapSize > 8e6, heapStats().objectCount > 0, all.at(late(-1)));`),
      USUAL,
    );
    expect(build.stderr).toContain("leave out the objects");
    expect(actual).toEqual(expected);
  });
  test("no warning for what a package could do", async () => {
    const { build } = await outcomes(
      {
        "main.mjs": `import { dump } from "dep"; ${LATE} if (late(false)) dump();`,
        "node_modules/dep/index.js": `exports.dump = () => require("node:v8").writeHeapSnapshot();`,
      },
      USUAL,
    );
    expect(build.stderr).not.toContain("leave out the objects");
  });
});

group("declarations that the build evaluates", () => {
  agrees(
    "what a module of a cycle imports later",
    [PREBUILT],
    lazy({
      "a.mjs": `import "./b.mjs"; import { list } from "./c.mjs"; export function get() { return list; } console.log(get());`,
      "b.mjs": `import { get } from "./a.mjs"; console.log(get());`,
      "c.mjs": `export var list = [1].map(x => x);`,
    }),
  );
  const names = Array.from({ length: 600 }, (_, n) => "v" + n);
  const padding = `globalThis.text = "${Buffer.alloc(2 ** 21, "word ")}";`;
  const largeCycle = lazy({
    "a.mjs": `import "./b.mjs"; ${names.map(name => `export var ${name} = [1, 2].length;`).join("")} console.log(${names.join("+")});`,
    "b.mjs": `import { v0 } from "./a.mjs"; console.log(v0); ${padding}`,
  });
  agrees("a large cycle", [[...PREBUILT, "--with", "caution"]], largeCycle);
  const readers = (value: string) =>
    names.map(name => `export var ${name} = ${value};`).join("") +
    `export function show() { console.log([${names}].join()); }`;
  const twoEntries = {
    "main.mjs": `import(process.argv[9] ? "./b.mjs" : "./a.mjs").then(async () => {
      for (const { show } of [await import("./a.mjs"), await import("./b.mjs")]) show(); }); ${padding}`,
    "a.mjs": `import { b } from "./b.mjs"; export var a = [1].map(String); ${readers("[b].join()")}`,
    "b.mjs": `import { a } from "./a.mjs"; export var b = [1].map(String); ${readers("[a].join()")}`,
  };
  const manyReaders = {
    "main.mjs": `import("./store.mjs").then(({ load }) => (load(), import("./a.mjs"))).then(a => a.show()); ${padding}`,
    "a.mjs": `import { store } from "./store.mjs"; ${readers('store.read("color")')}`,
    "store.mjs": `class Store { #map = new Map(); update(f) { f(this.#map); } read(key) { return this.#map.get(key); } }
    export const store = new Store(), load = () => store.update(map => map.set("color", process.argv.length));`,
  };
  for (const [name, files, risk] of [
    ["a large cycle", largeCycle, "may read before they are set"],
    ["a large cycle with two entries", twoEntries, "enters their cycle of imports elsewhere"],
    ["many readers of what a callback changes", manyReaders, "a callback may change"],
  ] as const) {
    test(name, async () => {
      const { build, expected, actual } = await outcomes(files, PREBUILT);
      expect(actual).toEqual({ ...expected, exitCode: 0 });
      expect(build.stderr).not.toContain("may be wrong");
    });
    test.skipIf(isASAN)(`${name} is reported without caution`, async () => {
      expect((await outcomes(files, ["--sealed", "--without", "linker,caution"])).build.stderr).toContain(risk);
    });
  }
  agrees(
    "a callback and a polyfill in a large program",
    [PREBUILT],
    lazy({
      "start.mjs": `import("./load.mjs").then(({ load }) => (load(), import("./a.mjs")));
    ${padding}`,
      "a.mjs": `import { store } from "./store.mjs";
    export const color = store.settings().get("color");
    export const copy = structuredClone(1);
    console.log(color, copy);`,
      "load.mjs": `import { store } from "./store.mjs";
    (function (root) { root.structuredClone = () => "replaced"; })(globalThis);
    export const load = () => store.update(map => map.set("color", process.argv.length));`,
      "store.mjs": `class Store { #map = new Map(); update(f) { f(this.#map); } settings() { return this.#map; } }
    export const store = new Store();`,
    }),
  );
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

group("large programs", () => {
  /** With a package of so many megabytes. */
  const large = (size: number, files: Files, [[entry, text]] = Object.entries(files)) => ({
    ...files,
    [entry]: text + (entry.endsWith(".cjs") ? 'require("padding");' : 'import "padding";'),
    "node_modules/padding/index.js": `globalThis.text = "${Buffer.alloc(size * 1e6, "word ")}";`,
  });
  const tried = (code: string) => `try { console.log(${code}); } catch (error) { console.log(error.name); }`;
  const zones = `function read(n) { return n ? text : count; }
    ${tried("read(0)")} ${tried("read(1)")}
    let count = process.argv[9];
    const text = [1].join();
    console.log(read(0), read(1));`;
  agrees(
    "dead zones of the entry",
    [USUAL, SEALED],
    large(
      2,
      esm(`const readers = new Map([[1, () => n]]); ${tried("readers.get(1)()")} ${tried("n = 5")}
      let n = process.argv.length; console.log(n);`),
    ),
  );
  agrees(
    "dead zones of packages and cycles",
    [USUAL, SEALED],
    large(
      2,
      lazy({
        "a.mjs": `import "p"; import "./b.mjs"; export const n = [1].join();`,
        "b.mjs": `import { n } from "./a.mjs"; ${tried("n")}`,
        "node_modules/p/index.mjs": zones,
      }),
    ),
  );
  for (const size of [0, 2])
    agrees(
      `a class that is assigned has left its dead zone, with ${size} MB`,
      [USUAL, SEALED],
      large(
        size,
        lazy({
          "a.mjs": `import "p";`,
          "node_modules/p/index.mjs": `function read() { return A; } ${tried("read()")}
        class A extends Map { static a = [1].at(0); }
        [A] = [null]; console.log(read());`,
        }),
      ),
    );
  test("what takes the linker is reported", async () => {
    const files = large(17, {
      "main.mjs": `import "./a.cjs";`,
      "a.cjs": `module.exports = [require("./b.mjs")]; delete require.cache[__filename];`,
      "b.mjs": `import a from "./a.cjs"; export const get = () => a;`,
    });
    const { stderr } = (await outcomes(files, USUAL)).build;
    expect(stderr).toContain('"a.cjs" is in a cycle with an ES module');
    expect(stderr).toContain('"a.cjs" deletes from require.cache');
  });
  agrees("dead zones of a large file", [USUAL], {
    "main.mjs": `import "p";`,
    "node_modules/p/index.mjs": `${zones} // ${Buffer.alloc(2e6, "word ")}`,
  });
});
