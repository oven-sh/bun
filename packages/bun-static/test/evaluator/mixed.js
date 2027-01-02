// Code from strings together with compiled code. With an argument, the engine starts midway and gets what has been made.

import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { inspect, types } from "node:util";

const run = (text, given = {}) => Function(...Object.keys(given), text)(...Object.values(given));
const startEngine = () => process.argv.length > 2 && new Bun.Transpiler();
const show = (...values) => console.log(values.map(value => inspect(value)).join(" "));
function failure(f) {
  try {
    return f();
  } catch (error) {
    return `${error.name}: ${error.message}`;
  }
}

class Compiled {
  #secret = 1;
  constructor(...given) {
    this.given = [new.target.name, ...given];
  }
  get secret() {
    return this.#secret;
  }
}
const Evaluated = run(
  `return class Evaluated extends Compiled {
    #own = 2;
    static count = 0;
    get secret() { return super.secret + this.#own + Evaluated.count++; }
  }`,
  { Compiled },
);
class Below extends Evaluated {
  get secret() {
    return super.secret * 2;
  }
}
show(new Below(1, 2), new Below().secret, new Evaluated(), Reflect.construct(Evaluated, [], Map) instanceof Map);
for (const Parent of [Array, Map, Error, EventEmitter, Uint8Array, RegExp, Object, Date]) {
  const made = run("return new (class Heir extends Parent { field = 1; })", { Parent });
  show(made instanceof Parent, made.field, made.constructor.name);
}

const functions = run(`return [function (a, b) {}, a => a, async function f() {}, function* g(a = 1) {},
  async function* h(...a) {}, class A {}, class B extends Map { static b = 1; }, { m() {} }.m, async () => {}]`);
for (const f of functions) {
  show(f, `${f}`, f.length, Object.keys(f), Object.hasOwn(f, "prototype"), f.constructor.name, f.bind().name);
  show(types.isAsyncFunction(f), types.isGeneratorFunction(f), Object.prototype.toString.call(f));
  show(typeof failure(f), typeof failure(() => new f()));
}

const AsyncFunction = (async () => {}).constructor;
const GeneratorFunction = function* () {}.constructor;
const AsyncGeneratorFunction = async function* () {}.constructor;
for (const C of [Function, AsyncFunction, GeneratorFunction, AsyncGeneratorFunction]) {
  class Heir extends C {}
  show(`${C()}`, `${new C("a", "b = 1", "// end")}`, C() instanceof C, new Heir("") instanceof Heir);
}

// These are suspended when the engine starts.
const storage = new AsyncLocalStorage();
const { promise, resolve } = Promise.withResolvers();
const waits = AsyncFunction("p", "s", "const kept = [s.getStore()]; kept.push(await p, s.getStore()); return kept");
const waiting = [1, 2].map(n => storage.run(n, waits, promise, storage));
const generator = GeneratorFunction(
  "inner",
  "try { return yield* inner; } finally { yield 'last'; }",
)(
  (function* () {
    return yield yield 1;
  })(),
);
const stream = AsyncGeneratorFunction(
  "inner",
  "for await (const item of inner) yield item + item",
)(
  (async function* () {
    try {
      yield* ["a", promise, "c"];
    } finally {
      show("closed");
    }
  })(),
);
show(generator.next(), await stream.next());
Bun.gc(true);
startEngine();
setTimeout(resolve, 1, "b");
show(generator.next(2), generator.map(item => item + "!").toArray(), generator.next(), await Promise.all(waiting));
for await (const item of stream) {
  show(item);
  break;
}

for (const text of [
  "const o = {}; o.a.b",
  "const o = { a: {} }; o.a.b(1, 2)",
  "const o = { a: 1 }; new o.a()",
  "const { a } = null",
  "const [a] = {}",
  "for (const a of undefined);",
  "let o; o[1] += 1",
  "missing",
  "'use strict'; missing = 1",
  "early; let early",
  "const fixed = 1; fixed++",
  "'use strict'; Object.freeze({ a: 1 }).a = 2",
  "1 in 2",
  "1 instanceof 2",
  "[1].map(2)",
  "class A {} A()",
  "class A extends 1 {}",
  "new (class extends Object { constructor() {} })",
  "new (class extends Object { constructor() { super(); super(); } })",
  "new (class extends Object { constructor() { return 1; } })",
  "class A { #a; static f(o) { return o.#a; } } A.f({})",
  "function* g() { it.next(); } const it = g(); it.next()",
  "function f() { f(); } f()",
  "function* g() { yield* g(); } g().next()",
])
  show(failure(() => run(text)));

// The names and the lines of the frames.
for (const text of [
  "function f() {\r\n throw new Error();\r }\n class A { constructor() { f(); } }\u2028 ({ get a() { new A(); } }).a",
  "[1].map(() => {\n compiled(); });",
  "class Own extends Error {}\n throw new Own();",
  "'use strict'; function last() { return compiled(); }\n last();",
  "function* g() {\n missing; }\n for (const a of g());",
  "function f() { const o = {}; Error.captureStackTrace(o, f); throw o; }\n function g() { f(); }\n g();",
  "function f(n) { n ? f(n - 1) : null.a; }\n f(500);",
  `function f(o) {${"try { o.a.b } catch {}\r\n".repeat(300)}\r\u2028 o.b.c;${"\no.a;".repeat(300)} }\n f({});`,
]) {
  const compiled = () => {
    throw new Error();
  };
  try {
    run(text, { compiled });
  } catch ({ stack }) {
    show([...stack.matchAll(/at (.*) \(file:.*:(\d+):/g)].map(([, name, line]) => `${name} ${line}`).join());
  }
}

// An error does not keep the variables of its functions, nor a suspended function those that it is done with.
for (const text of [
  "return held => (() => new Error(typeof held))()",
  "function* f(held) { held.a; yield; } return held => { const g = f(held); g.next(); return g; }",
]) {
  const make = run(text);
  const pairs = Array.from({ length: 100 }, () => ({})).map(held => [new WeakRef(held), make(held)]);
  await new Promise(setImmediate);
  Bun.gc(true);
  // The engine does keep the latter.
  show(!process.execPath.endsWith("/main") || pairs.filter(([held]) => held.deref()).length < 50, String(pairs[0][1]));
}

// The program does not spell these methods.
show(run(`return [Math.${"hyp".concat("ot")}(3, 4), (5).${"toExpon".concat("ential")}()]`));

show(run(`return {}.${"__lookupG".concat("etter__")}("a")`));

// An error at each depth must not take a walk over the whole stack.
show(failure(() => run("function f() { try { f(); } catch { null.a; } } f()")));

// The list of the arguments is emptied before they are used.
for (const text of [
  "function (a = clear(), ...rest) { return rest; }",
  "function () { return [...arguments]; }",
  "class { a = clear(); constructor(...all) { return [...all, ...arguments]; } }",
]) {
  const list = Array.from({ length: 5000 }, (_, n) => (n ? [n] : undefined));
  const clear = () => {
    list.length = 0;
    Bun.gc(true);
  };
  const f = run(`return ${text}`, { clear });
  const target = Object.defineProperty(f.bind(), "prototype", { get: clear });
  show(Reflect.construct(f, list, target).slice(-2));
}

// More than the operands of an instruction can count.
const many = (count, f, between = "") => Array.from({ length: count }, (_, n) => f(n)).join(between);
show(
  run(`return [${many(70000, n => n + 0.5, ",")}]`).at(-1),
  run(`return {${many(40000, n => `k${n}: "${n}"`, ",")}}`).k39999,
  run(
    `let sum = 0; for (let n = 0; n < 2; n++) try { ${many(40000, n => `sum += ${n};`)} null.a } catch {} return sum`,
  ),
  run(`return Math.max(${many(5000, n => n, ",")})`),
  run(`${many(5000, n => `let v${n} = ${n};`)} return () => v1 + v4999`)(),
  run(`switch (n) { ${many(5000, n => `case ${n}: return "${n}";`)} }`, { n: 4321 }),
  run(`return ${many(500, n => `"${n}" + a`, "+")}`, { a: 1 }).length,
);

const tagged = "const f = () => (strings => strings)`a`; return [f(), f()]";
show(new Set([...run(tagged), ...run(tagged)]).size);

if (startEngine()) {
  const { runInThisContext, runInNewContext } = await import("node:vm");
  console.log(functions, new Evaluated(), generator, structuredClone(new Below()));
  const inEngine = runInThisContext(`async (C, g, h) => {
    class D extends C {}
    return JSON.stringify([new D(1).secret, new D(1), [...g(3)], await Array.fromAsync(h()), String(g)]);
  }`);
  show(await inEngine(Evaluated, GeneratorFunction("a", "yield a"), AsyncGeneratorFunction("yield 1; yield 2")));
  show(
    run(`${many(40000, n => `var v${n} = ${n};`)} return v39999`),
    run(`${many(20000, n => `function f${n}() { return ${n}; }`)} return f5()`),
    failure(() => {
      const f = run(`${many(60, n => `function f${n + 1}() { f${n}(); f${n}(); }`)} function f0() {} return f60`);
      runInNewContext("f()", { f }, { timeout: 1 });
    }),
    failure(() => run("{".repeat(1e6))),
    failure(() => Function("/*", "*/) {")),
    failure(() => Function("}, function () {")),
    failure(() => AsyncFunction("a = await 1", "")),
    failure(() => GeneratorFunction("yield", "")),
  );
}
