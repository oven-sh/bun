// Static objects in the engine's hands.
import crypto from "node:crypto";
import fs from "node:fs";
import stream from "node:stream";
import util from "node:util";
import v8 from "node:v8";
import vm from "node:vm";

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return [e.name, e.code, e.message].join(" ");
  }
}
console.log("run time");

// Functions
{
  console.log(
    async function a() {},
    function* g() {},
    async function* h() {},
    class A extends Map {},
    () => {},
  );
  console.log(
    util.inspect([
      async function a() {},
      function* g() {},
      class B extends Error {
        static x = 1;
      },
      Object.assign(function f() {}, { a: 1 }),
      function q() {}.bind(1),
    ]),
  );
}
// Weak collections
{
  console.log(new WeakSet(), new WeakMap(), util.inspect([new WeakSet(), new WeakMap(), new WeakRef({ a: 1 })]));
}
// Promises
{
  const r = Promise.reject(3);
  r.catch(() => {});
  class Q extends Promise {}
  console.log(
    util.inspect([Promise.resolve({ a: 1 }), r, new Promise(() => {}), Q.resolve(1)]),
    Promise.resolve(4),
    Bun.peek(Promise.resolve(5)),
  );
}
// Copies with properties
{
  class D extends Date {
    x = 1;
  }
  class R extends RegExp {
    y = 2;
  }
  class U extends Uint8Array {
    z = 3;
  }
  console.log(
    util.inspect([
      new D(0),
      new R("a"),
      new U(2),
      Object.assign(Buffer.from("a"), { k: 1 }),
      Object.assign(new Number(1), { a: 1 }),
      "ab".match(/(?<x>a)/),
    ]),
  );
}
// The same in evaluated code
{
  const p = Object.assign(Promise.resolve(1), {
      cancel() {
        return 2;
      },
    }),
    b = Object.assign(Buffer.from("a"), { tag: 3 });
  class D extends Date {
    toJSON() {
      return "mine";
    }
  }
  console.log(vm.runInThisContext("(p,b)=>[p.cancel?.(),b.tag]+''")(p, b), await Response.json({ d: new D(0) }).text());
}
// Changes to copies
{
  const d = new Date(0),
    r = /a/g,
    u = new URL("http://a/b"),
    q = new URLSearchParams("a=1");
  vm.runInThisContext(
    "(o,r,u,q)=>{o.d.setTime(5);o.d.setTime(+o.d+1);r.test('aa');u.pathname='/c';u.searchParams.set('k','v');q.append('b',2)}",
  )({ d }, r, u, q);
  console.log(+d, r.lastIndex, u.href, "" + q);
}
// A pattern that is sent again
{
  const o = { r: /a/g };
  console.log(vm.runInThisContext("o=>{let n=0;while(o.r.exec('aaa')&&n<9)n++;return n}")(o));
}
// Classes
{
  const t = util.types;
  console.log(
    t.isAsyncFunction(async () => {}),
    t.isGeneratorFunction(function* () {}),
    t.isGeneratorObject((function* () {})()),
    t.isMapIterator(new Map().keys()),
    t.isSetIterator(new Set().keys()),
    t.isWeakMap(new WeakMap()),
    t.isWeakSet(new WeakSet()),
    t.isProxy({}),
    t.isProxy(() => {}),
    t.isNativeError(Object.create(Error.prototype)),
  );
}
// Equality
{
  const w = new WeakMap();
  console.log(
    util.isDeepStrictEqual(w, new WeakMap()),
    util.isDeepStrictEqual(Object.assign(new Date(0), { a: 1 }), new Date(0)),
    util.isDeepStrictEqual(Object.assign(/a/, { a: 1 }), /a/),
    Bun.deepEquals(new Error("a"), new Error("b")),
    util.isDeepStrictEqual(
      (function () {
        return arguments;
      })(1),
      { 0: 1 },
    ),
  );
}
// Cloning
{
  const e = structuredClone(new RangeError("x", { cause: 1 }));
  console.log(
    e instanceof RangeError,
    e.cause,
    attempt(() => structuredClone(new WeakMap())),
    attempt(() => structuredClone({ f() {} })),
    attempt(() => structuredClone(new Proxy({}, {}))),
    attempt(() => structuredClone([1].values())),
  );
  console.log(v8.deserialize(v8.serialize({ m: new Map([[1, { a: 2 }]]) })));
}
// Transfers
{
  const b = new Uint8Array([1, 2]);
  console.log(
    structuredClone(b, { transfer: [b.buffer] }),
    b.length,
    attempt(() => structuredClone(b.buffer, { transfer: [b.buffer] })).slice(0, 14),
  );
}
// Custom printers
{
  class P {
    #x = 1;
    [util.inspect.custom](d, o, i) {
      return { x: this.#x, m: new Map([[1, { a: 1 }]]) };
    }
  }
  class S {
    v = { q: 1 };
    [util.inspect.custom](d, o, i) {
      return "S " + i(this.v, o);
    }
  }
  class I {
    a = 1;
    [util.inspect.custom]() {
      return this;
    }
  }
  console.log(new P(), new S(), util.inspect([new P(), new S(), new I()]));
}
// Errors
{
  const e = new Error("x");
  vm.runInThisContext("e=>{Error.captureStackTrace(e);e.k=1;for(let i=0;i<200;i++)e['p'+i]=i;Object.freeze(e)}")(e);
  console.log(e.k, e.p7, Object.isFrozen(e), structuredClone(e).message);
}
// The ticks of a promise of the engine
{
  const p = new Response("a").text();
  await p;
  const o = [];
  p.then(() => o.push("host then"));
  (async () => {
    await p;
    o.push("host await");
  })();
  (async () => p)().then(() => o.push("ret"));
  Promise.all([p]).then(() => o.push("all"));
  let q = Promise.resolve();
  for (let i = 0; i < 6; i++)
    q = q.then(() => {
      o.push(i);
    });
  await q;
  console.log(o.join(), Promise.resolve(p) === p);
}
// Global variables
{
  globalThis.hits = 1;
  (0, eval)("hits++" + " ".repeat(process.argv.length));
  console.log(hits);
  vm.runInThisContext("hits=7; var fresh=2");
  console.log(hits, fresh);
  new Function("delete globalThis.hits" + " ".repeat(process.argv.length))();
  console.log(typeof hits);
}
// A busy one
{
  for (let i = 0; i < 99; i++) globalThis.counter = i;
  vm.runInThisContext("counter+=2");
  console.log(counter, Object.keys(globalThis).includes("counter"));
}
// Weak keys
{
  const c = new AbortController();
  const res = {};
  util.aborted(c.signal, res).then(() => console.log("aborted", res));
  await Bun.sleep(1);
  Bun.gc(true);
  await Bun.sleep(1);
  Bun.gc(true);
  c.abort();
  const w = vm.runInThisContext("new WeakMap");
  w.set(res, 1);
  await Bun.sleep(1);
  Bun.gc(true);
  await Bun.sleep(1);
  console.log(w.get(res));
}
// A hash as a stream
{
  const h = crypto.createHash("sha512");
  h.end("a");
  console.log(h.read().length);
}
// Computed modules
{
  for (const name of ["dgram", "node:tty"]) console.log(typeof (await import(name)).default);
}
// A patched class of streams
{
  const push = stream.Readable.prototype.push;
  let n = 0;
  stream.Readable.prototype.push = function (...a) {
    n++;
    return push.apply(this, a);
  };
  for await (const c of fs.createReadStream("/etc/passwd"));
  console.log(n);
  stream.Readable.prototype.push = push;
  for await (const c of fs.createReadStream("/etc/passwd"));
  console.log(n);
}
// An error that nothing listens to
{
  const e = new Error("x");
  e.code = "C";
  const s = fs.createReadStream("/etc/passwd");
  process.on("uncaughtException", x => console.log(x === e, Object.keys(x)));
  s.destroy(e);
}
