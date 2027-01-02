// What fuzzing has found in programs that run scripts.
import util from "node:util";
import vm from "node:vm";

const [run, other] = [text => vm.runInThisContext(text), text => vm.runInNewContext(text)];
const cross = x => run("x => typeof x")(x);
const bare = o => Object.setPrototypeOf(o, null);
const outcome = f => {
  try {
    return f();
  } catch (error) {
    return error.name ?? error;
  }
};
/** Runs the function at each of the last depths before the stack ends. */
function nearTheEnd(left, descend, f) {
  function down() {
    try {
      descend(down);
    } catch (error) {
      if (left-- <= 0) return;
      try {
        f(left);
      } catch {}
      throw error;
    }
    return 0;
  }
  down();
}
const CASES = {
  async "the first tick at the end of the engine's stack"() {
    const { nextTick } = process;
    let waiting = 0;
    nearTheEnd(20, run("f => [f()]"), () => (nextTick(() => waiting--), waiting++));
    await new Promise(resolve => setImmediate(resolve));
    return waiting;
  },
  "requests at the end of the static stack"() {
    const read = run("o => o.b");
    let wrong = 0;
    nearTheEnd(
      500,
      f => [f()],
      b => (wrong += read({ b }) !== b),
    );
    return wrong;
  },
  "the prototype of another copied class": () =>
    [URL, URLSearchParams].map(C => cross(Object.setPrototypeOf(new TextEncoder(), C.prototype))),
  "numbers with the prototype of a Buffer": () =>
    run("x => x[0]")(Object.setPrototypeOf(Float64Array.of(1.5), Buffer.prototype)),
  "many proxies inside each other"() {
    let [deep, wide] = [{}, {}];
    for (let n = 0; n < 1e6; n++) deep = new Proxy(deep, {});
    for (let n = 0; n < 40; n++) wide = new Proxy(wide, wide);
    return (outcome(() => cross(deep)), outcome(() => cross(wide)), cross({}));
  },
  "a proxy that is revoked later"() {
    const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
    const read = run("p => () => p.a")(proxy);
    return [read(), revoke(), outcome(read)];
  },
  async "strings above the limit"() {
    const long = "let s = 'a'; for (let n = 0; n < 30; n++) s += s;";
    outcome(() => other(`${long} s`).length);
    try {
      await run(`{ ${long} Promise.resolve(s) }`);
    } catch {}
    return other(
      `f => { ${long} try { f(s); } catch (error) { return typeof error === "string" || error instanceof Object; } return true; }`,
    )(() => {});
  },
  "more keys than arguments": () => run("o => Reflect.ownKeys(o).length")(Array(1.1e6).fill(0)),
  "lastIndex leads nowhere"() {
    const context = vm.createContext(bare({ pattern: bare(/a/) }));
    vm.runInContext("pattern.lastIndex = {}", context);
    return vm.runInContext("pattern.lastIndex instanceof Object", context);
  },
  "nor does a promisified function": () => util.promisify(() => {}).prototype,
  "a generator in a context": () =>
    other("g => [...g].join()")(
      (function* () {
        yield* [1, 2];
      })(),
    ),
  "names on arrays"() {
    const [heir, adopted, plain] = [
      new (class extends Array {})(),
      Object.setPrototypeOf([], other("Array.prototype")),
      [],
    ];
    other("(a, b) => { 'use strict'; a.x = new Proxy(b, { set: Reflect.set }).x = 1; }")(heir, plain);
    adopted.x = 2;
    return [heir.x, adopted.x, plain.x];
  },
  "a thrown DOMException"() {
    const error = new DOMException("a", "AbortError");
    return run("(f, x) => { try { f(); } catch (e) { return [e === x, e.name].join(); } }")(() => {
      throw error;
    }, error);
  },
  "the program resets what a script has set in a copy"() {
    const [bytes, advance] = [Buffer.alloc(1), other("bytes => bytes.at++")];
    return [0, 0, 1].map(at => advance(Object.assign(bytes, { at })));
  },
  "what the program does to them"() {
    const [date, url] = [Object.assign(new Date(0), { a: 1, 2: 3 }), Object.assign(new URL("http://a"), { a: 1 })];
    (cross(date), delete date.a, Object.freeze(date), run("o => Object.seal(o)")(url));
    return [run("o => [Object.keys(o), Object.isFrozen(o)].join()")(date), cross(url)];
  },
  "a frozen pattern": () => outcome(() => run("p => p.test('a')")(Object.freeze(Object.assign(/a/g, { a: 1 })))),
  "a timeout while a value crosses"() {
    const context = vm.createContext({ f() {}, x: 7n ** 9000n });
    for (let n = 0; n < 50; n++)
      outcome(() => vm.runInContext("for (const y = x; ; ) f(y, y + '')", context, { timeout: 1 }));
  },
  "a WeakRef has no clone": () => outcome(() => structuredClone(new WeakRef(CASES))),
  "locales without a prototype": () => Intl.getCanonicalLocales(bare(["EN"])),
  "a script's own Worker"() {
    const counter = { n: 0 };
    for (const f of [run, other]) new (f("(class Worker { constructor(o) { o.n++; } terminate() {} })"))(counter);
    return counter;
  },
  "a script tries a cycle of prototypes"() {
    const [foreign, C] = [run("({})"), class {}];
    const heir = Object.create(foreign);
    run("(a, b) => Reflect.setPrototypeOf(a, b)")(foreign, heir);
    (outcome(() => heir instanceof C), outcome(() => run("o => o instanceof Map")(heir)));
  },
  "a script gives a bare object of the host a bare prototype": () =>
    [new Headers(), new Blob([]), new DOMException()].map(o =>
      other("(box, above) => (Object.setPrototypeOf(box.o, above), typeof box.o.constructor)")(
        bare({ o: bare(o) }),
        bare({}),
      ),
    ),
  "a view of a bare buffer": () => new Uint8Array(bare(new ArrayBuffer(3))).length,
  "an endless list to format": () =>
    outcome(() =>
      new Intl.ListFormat("en").format({
        *[Symbol.iterator]() {
          for (;;) yield 1;
        },
      }),
    ),
  "a script moves a buffer"() {
    const bytes = new Uint8Array(4);
    return (other("b => b.buffer.transfer()")(bytes), [bytes.length, bytes.buffer.detached]);
  },
  "many dates"() {
    const dates = Array.from({ length: 2000 }, () => new Date(0));
    return (run("all => all.forEach(d => d.setTime(1))")(dates), dates.filter(d => +d).length);
  },
  async "a date in a job of the engine"() {
    const date = new Date(0);
    return (await vm.runInNewContext("(async () => { await 0; date.setTime(4); })()", { date }), +date);
  },
  "a copy of the engine's date": () => +new Date(run("new Date(5)")),
  "weak references": () =>
    run("(a, b) => [typeof a.deref(), b.unregister({})].join()")(
      new WeakRef(CASES),
      new FinalizationRegistry(() => {}),
    ),
  "the text of functions": () => [async function () {}, class extends Map {}].map(run("f => /native/.test(f)")),
  "the tag of arguments"() {
    return run("x => Object.prototype.toString.call(x)")(arguments);
  },
  "a trace for a static object": () => run("o => (Error.captureStackTrace(o), typeof o.stack)")({}),
  "a key that the loop deletes"() {
    const [o, keys] = [run("({ a: 1, b: 2 })"), []];
    for (const key in o) (keys.push(key), delete o.b);
    return keys;
  },
  "several keys that the loop deletes"() {
    const [o, keys] = [run("({ 1: 0, 2: 0, a: { x: 1 }, b: 2, c: 3, d: 4 })"), []];
    for (const key in o) {
      for (const inner in o[key]) keys.push(inner);
      (keys.push(key), delete o[key], key === "1" && delete o[2], key === "a" && delete o.b && delete o.d);
    }
    return keys;
  },
  "a cycle of prototypes"() {
    const o = {};
    const foreign = run("({})");
    return [
      Reflect.setPrototypeOf(o, run("o => Object.create(o)")(o)),
      Reflect.setPrototypeOf(foreign, Object.create(foreign)),
    ];
  },
  "columns": () => util.inspect(new Int16Array(70)),
};
for (const [name, f] of Object.entries(CASES)) console.log(name, JSON.stringify(await f()));
