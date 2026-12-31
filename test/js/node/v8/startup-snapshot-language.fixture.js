const assert = require("assert");
const { setDeserializeMainFunction } = require("v8").startupSnapshot;
globalThis.ran = (globalThis.ran || 0) + 1;
const checks = [];
const check = (name, f) => checks.push([name, f]);
{
  let n = 0;
  const inc = () => ++n,
    get = () => n;
  inc();
  inc();
  check("closure", () => {
    assert.equal(get(), 2);
    inc();
    assert.equal(get(), 3);
  });
}
{
  const mk = x => () => x++;
  const a = mk(1),
    b = mk(10);
  a();
  check("two closures", () => {
    for (let i = 0; i < 20000; i++) {
      a();
      b();
    }
    assert.equal(a(), 20002);
    assert.equal(b(), 20010);
    const c = mk(5);
    assert.equal(c(), 5);
  });
}
{
  const fs = [];
  for (let i = 0; i < 3; i++) fs.push(() => i);
  check("loop", () =>
    assert.deepEqual(
      fs.map(f => f()),
      [0, 1, 2],
    ),
  );
}
{
  class A {
    #x = 1;
    static #s = 5;
    y = this.#x + 1;
    static z = 7;
    #m() {
      return this.#x;
    }
    get #g() {
      return 9;
    }
    set #g(v) {
      this.#x = v;
    }
    static #sm() {
      return A.#s;
    }
    m() {
      return this.#m() + this.#g;
    }
    set(v) {
      this.#g = v;
    }
    static s() {
      return A.#sm();
    }
    static has(o) {
      return #x in o;
    }
    arrow = () => this.#x;
    ["comp" + 1] = 3;
  }
  class B extends A {
    #p = 2;
    constructor() {
      const f = () => super();
      f();
      this.t = () => [this, new.target];
    }
    m() {
      return super.m() + this.#p;
    }
  }
  class C extends B {}
  class D {}
  const a = new A(),
    b = new B(),
    c = new C();
  a.set(4);
  check("class", () => {
    assert.equal(a.m(), 13);
    assert.equal(b.m(), 12);
    assert.equal(c.m(), 12);
    assert.equal(A.s(), 5);
    assert(A.has(b));
    assert(!A.has({}));
    assert.equal(a.arrow(), 4);
    assert.equal(new C().m(), 12);
    assert.equal(new A().comp1, 3);
    assert.equal(A.z, 7);
    assert(c instanceof A);
    assert.deepEqual(c.t(), [c, C]);
    assert.equal(D.name, "D");
    assert.equal(String(D), "class D {}");
    new D();
    assert.throws(() => A.prototype.m.call({}), TypeError);
    assert.throws(() => A(), TypeError);
    assert.deepEqual(Reflect.ownKeys(A), ["length", "name", "prototype", "s", "has", "z"]);
  });
}
{
  const k = {};
  const m = new Map([
    [k, 1],
    ["a", k],
    [NaN, 2],
  ]);
  m.delete("a");
  m.set("a", m);
  const s = new Set([k, 1, "x"]);
  check("map", () => {
    assert.equal(m.get(k), 1);
    assert.deepEqual([...m.keys()], [k, NaN, "a"]);
    assert.equal(m.get("a"), m);
    assert(s.has(k));
  });
}
{
  const k = {},
    v = {};
  const wm = new WeakMap([
      [k, v],
      [{}, 1],
    ]),
    ws = new WeakSet([k]);
  const r = new WeakRef(k);
  const dead = new WeakRef({});
  check("weak", () => {
    assert.equal(wm.get(k), v);
    assert(ws.has(k));
    assert.equal(r.deref(), k);
    assert.equal(dead.deref(), undefined);
  });
}
{
  const ab = new ArrayBuffer(16);
  const a = new Uint8Array(ab, 4, 4),
    b = new DataView(ab),
    c = new Float64Array([1.5, NaN]),
    d = new BigInt64Array([-1n]);
  a[0] = 7;
  const rb = new ArrayBuffer(4, { maxByteLength: 8 }),
    t = new Uint8Array(rb);
  const sab = new SharedArrayBuffer(4);
  const buf = Buffer.from("héllo");
  const det = new ArrayBuffer(4);
  const dv = new Uint8Array(det);
  det.transfer();
  check("typed", () => {
    assert.equal(b.getUint8(4), 7);
    a[1] = 8;
    assert.equal(b.getUint8(5), 8);
    assert.equal(a.buffer, ab);
    assert.deepEqual([...c], [1.5, NaN]);
    assert.equal(d[0], -1n);
    rb.resize(8);
    assert.equal(t.length, 8);
    assert(sab instanceof SharedArrayBuffer);
    assert(Buffer.isBuffer(buf));
    assert.equal(buf.toString(), "héllo");
    assert(det.detached);
    assert.equal(dv.length, 0);
  });
}
{
  const p = Promise.resolve(1),
    r = Promise.reject(new Error("x"));
  r.catch(() => {});
  let res;
  const log = [];
  const q = new Promise(x => (res = x));
  const d = q.then(v => {
    log.push(v);
    return v + 1;
  });
  q.then(
    v => log.push(-v),
    () => {},
  );
  const w = Promise.withResolvers();
  check("promise", async () => {
    assert.equal(await p, 1);
    await assert.rejects(r, /x/);
    res(5);
    res(6);
    assert.equal(await d, 6);
    assert.deepEqual(log, [5, -5]);
    w.reject(1);
    await assert.rejects(w.promise);
  });
}
{
  const r = /a(?<n>b)/gu;
  r.lastIndex = 1;
  r.foo = 1;
  const d = new Date(5);
  check("regexp", () => {
    assert.equal(r.lastIndex, 1);
    assert.equal(r.exec("abab").index, 2);
    assert.equal(r.flags, "gu");
    assert.equal(+d, 5);
  });
}
{
  class E extends TypeError {
    code = 1;
  }
  const e = new E("m", { cause: 3 }),
    stack = e.stack,
    l = new RangeError("lazy");
  const o = {};
  Error.captureStackTrace(o);
  let ne;
  try {
    require("fs").readFileSync("/nonexistent");
  } catch (x) {
    ne = x;
  }
  const ag = new AggregateError([1], "a");
  check("error", () => {
    assert(e instanceof TypeError);
    assert.equal(e.stack, stack);
    assert.equal(e.cause, 3);
    assert.match(l.stack, /language\.fixture\.js/);
    assert(require("util").types.isNativeError(e));
    assert.match(o.stack, /language\.fixture\.js/);
    assert.equal(ne.code, "ENOENT");
    assert.deepEqual(ag.errors, [1]);
  });
}
{
  const s = Symbol("s"),
    n = Symbol(),
    f = Symbol.for("f");
  const o = Object.freeze({
    [s]: 1,
    [n]: 2,
    [f]: 3,
    [Symbol.iterator]: 4,
    get a() {
      return 1;
    },
    5: 1,
    b: -0,
    c: 2n ** 70n,
    d: -(2n ** 64n),
    u: "\ud800",
  });
  check("symbols", () => {
    assert.equal(o[s], 1);
    assert.equal(n.description, undefined);
    assert.equal(o[Symbol.for("f")], 3);
    assert(Object.isFrozen(o));
    assert(Object.is(o.b, -0));
    assert.equal(o.c, 2n ** 70n);
    assert.equal(o.d, -(2n ** 64n));
    assert.equal(o.u, "\ud800");
  });
}
{
  const a = [1, , 3];
  a.x = 1;
  const big = [];
  big[1e9] = 1;
  const fr = Object.freeze([1]);
  const acc = [];
  Object.defineProperty(acc, 0, {
    get() {
      return 5;
    },
  });
  class L extends Array {}
  const l = L.of(1, 2);
  const e = new Array(5);
  check("array", () => {
    assert(!(1 in a));
    assert.equal(a.length, 3);
    assert.equal(big.length, 1e9 + 1);
    assert.throws(() => {
      "use strict";
      fr.push(1);
    });
    assert.equal(acc[0], 5);
    assert(l.map(x => x) instanceof L);
    assert.equal(e.length, 5);
  });
}
{
  function f(a, b, c, d, e) {
    return [this, a, b, c, d, e];
  }
  const b = f.bind(1, 2, 3, 4, 5),
    bb = b.bind(null);
  const p = new Proxy(f, { get: (t, k) => k });
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  check("bound", () => {
    assert.equal(b(6).length, 6);
    assert.equal(bb.name, "bound bound f");
    assert.equal(b.length, 1);
    assert.equal(p.zip, "zip");
    assert.throws(() => proxy.x);
  });
}
{
  function* g() {
    yield 1;
  }
  async function a() {
    return 2;
  }
  async function* ag() {
    yield 3;
  }
  g.prototype.x = 1;
  const done = g();
  [...done];
  const asyncDone = ag();
  asyncDone.next().then(() => asyncDone.next());
  check("gen", async () => {
    assert.deepEqual([...g()], [1]);
    assert.equal(g().x, 1);
    assert.equal(await a(), 2);
    for await (const v of ag()) assert.equal(v, 3);
    for (const finished of [done, asyncDone]) {
      assert.deepEqual(await finished.next(), { value: undefined, done: true });
      assert.deepEqual(await finished.return(4), { value: 4, done: true });
      await assert.rejects(async () => finished.throw(new Error("thrown")), /thrown/);
      for await (const v of finished) assert.fail(v);
    }
  });
}
{
  const late = () => tdz;
  check("tdz", () => assert.throws(late, ReferenceError));
  try {
    throw 1;
  } catch {}
  if (false) {
  }
  var skip = 1;
  (() => {
    checks.tdz2 = () => q;
    return;
    let q;
  })();
  let tdz0;
  function x() {
    return tdz0;
  }
  let tdz = (check("tdz2", () => assert.throws(checks.tdz2, ReferenceError)), checks.splice(checks.length - 2, 1), 1);
}
{
  const f = new Function("a", "return () => a + globalThis.ran");
  const g = f(1);
  const h = (0, eval)("var evv = 3; let el = 4; () => evv + el");
  const v = require("vm").runInThisContext("let gl = 5; var gv = 6; function gf() { return gl + gv }; gf");
  check("eval", () => {
    assert.equal(g(), 2);
    assert.equal(f(2)(), 3);
    assert.equal(h(), 7);
    assert.equal(evv, 3);
    assert.equal(v(), 11);
    assert.equal((0, eval)("gl"), 5);
    assert.equal(globalThis.gf, v);
  });
}
{
  const o = {
    getThis() {
      return this;
    },
  };
  const compile = source => require("vm").compileFunction(source, [], { contextExtensions: [o] });
  const calls = [compile("return getThis()"), compile("return eval('() => getThis()')")()];
  with (o) {
    calls.push(() => getThis(), eval("() => getThis()"), eval("'use strict'; () => getThis()"));
  }
  check("this of a call through a with scope", () => {
    for (const call of calls) assert(call() === o, String(call));
  });
}
{
  const o = { w: 1 };
  let f;
  with (o) {
    f = () => w;
  }
  function se() {
    eval("var inj = 2");
    return () => inj;
  }
  const i = se();
  function de(a) {
    return eval("() => a");
  }
  const d = de(4);
  function ev(a) {
    return s => eval(s);
  }
  const e = ev(8);
  check("with", () => {
    o.w = 2;
    assert.equal(f(), 2);
    assert.equal(i(), 2);
    assert.equal(d(), 4);
    assert.equal(e("a"), 8);
  });
}
{
  const args = (function () {
      return arguments;
    })(1, 2),
    sargs = (function () {
      "use strict";
      return arguments;
    })(3);
  check("args", () => {
    assert.deepEqual([...args], [1, 2]);
    assert.equal(Object.prototype.toString.call(args), "[object Arguments]");
    assert.throws(() => sargs.callee);
    assert.equal(typeof args.callee, "function");
  });
}
{
  const tag = s => s;
  const f = () => tag`a${1}b`;
  const t = f();
  check("template", () => assert.equal(f(), t));
}
{
  Array.prototype.myExt = function () {
    return 1;
  };
  const orig = Math.max;
  Math.max = (...a) => orig(...a) + 1;
  delete Math.min;
  Object.freeze(JSON);
  check("patch", () => {
    assert.equal([].myExt(), 1);
    assert.equal(Math.max(1, 2), 3);
    assert.equal(Math.min, undefined);
    assert(Object.isFrozen(JSON));
    delete Array.prototype.myExt;
  });
}
{
  const EE = require("events");
  const e = new EE();
  const log = [];
  e.once("a", x => log.push(x));
  e.on("a", x => log.push(-x));
  const pr = require("util").promisify((a, cb) => cb(null, a));
  const dep = require("util").deprecate(() => 1, "x");
  process.on("custom", x => log.push(x));
  check("events", async () => {
    e.emit("a", 1);
    e.emit("a", 2);
    process.emit("custom", 9);
    assert.deepEqual(log, [1, -1, -2, 9]);
    assert.equal(await pr(3), 3);
  });
}
{
  const w = [new String("ab"), new Number(1), new Boolean(false), Object(Symbol.iterator), Object(1n)];
  const np = Object.create(null);
  np.a = 1;
  const nf = function named() {
    return named;
  };
  Object.defineProperty(nf, "name", { value: "z" });
  const dn = () => {};
  delete dn.name;
  const o = {
    m() {
      return super.toString;
    },
    ["x" + 1]: function () {},
  };
  check("misc", () => {
    assert.equal(w[0].length, 2);
    assert.equal(+w[1], 1);
    assert.equal(Object.getPrototypeOf(np), null);
    assert.equal(nf(), nf);
    assert.equal(nf.name, "z");
    assert(!Object.hasOwn(dn, "name"));
    assert.equal(o.m(), Object.prototype.toString);
    assert.equal(o.x1.name, "x1");
  });
}
{
  const { Readable, Transform } = require("stream");
  const r = new Readable({ read() {} });
  r.push("abc");
  r.push(null);
  const t = new Transform({
    transform(c, e, cb) {
      cb(null, String(c).toUpperCase());
    },
  });
  check("stream", async () => {
    let s = "";
    for await (const c of r.pipe(t)) s += c;
    assert.equal(s, "ABC");
  });
}
{
  const it = [1, 2, 3][Symbol.iterator]();
  it.next();
  const getter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
  const ug = Object.getOwnPropertyDescriptor(URL.prototype, "href").get;
  check("iter", () => {
    assert.deepEqual([...it], [2, 3]);
    assert.equal(getter.call(new Uint8Array()), "Uint8Array");
    assert.equal(ug.call(new URL("a:b")), "a:b");
  });
}
setDeserializeMainFunction(async () => {
  let bad = 0;
  assert.equal(globalThis.ran, 1);
  for (const [n, f] of checks) {
    try {
      await f();
    } catch (e) {
      bad++;
      console.log("FAIL", n, e);
    }
  }
  console.log(bad ? "BAD" : "ok " + checks.length);
});
