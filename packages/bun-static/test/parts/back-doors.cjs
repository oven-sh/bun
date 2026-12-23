// The runtime hands out values that the program has not passed on. What a door gives may differ from Bun, but no proof may be wrong.
const sites = change => {
  Error.prepareStackTrace = (_, all) =>
    all.forEach(site => {
      try {
        change(site);
      } catch {}
    });
  new Error().stack;
  Error.prepareStackTrace = undefined;
};
const unhandled = change =>
  new Promise(resolve =>
    process.once("unhandledRejection", (_, promise) => {
      try {
        change(promise);
      } catch {}
      setTimeout(resolve);
    }),
  );
const mark = process.env.ENGINE ? "/* bun:jsc */" : "";
const evaluate = (code, o) => (0, eval)(`${mark} o => { ${code} }` + process.argv.slice(9))(o);
const text = () => "x".repeat(process.argv.length + 40);
const doors = {
  setAsList() {
    const list = new Set([1]);
    return ((list.length = 1), (list[0] = "x"), Reflect.apply(a => a, null, list));
  },
  async thenOfList() {
    const all = Promise.all([1]);
    (await all).then = resolve => resolve("x");
    return all.then();
  },
  noConstructor() {
    return new Buffer.byteLength("x").a;
  },
  askedThroughBound() {
    let a = 1;
    class Asked {
      static [Symbol.hasInstance]() {
        return (a = "x");
      }
    }
    return {} instanceof Asked.bind() && a;
  },
  madeInLoop() {
    class Late extends class {
      a = 1;
    } {
      constructor(count) {
        for (let n = 0; n < count; n++)
          if (n === 1) super();
          else if (n === 9) super();
          else if (n) this.a = "x";
      }
    }
    return new Late(3).a;
  },
  keptInLoop() {
    for (let n = 0; n < 3; n++) {
      if (n === 2) return a;
      if (!n) var a = "x";
    }
  },
  largeKey() {
    const bytes = new Uint8Array(1),
      key = 10n ** 30n;
    return ((bytes[key] = "x"), bytes[key]);
  },
  largeKeyReflected() {
    const bytes = new Uint8Array(1),
      key = 10n ** 30n;
    return ((bytes[key] = "x"), Reflect.get(bytes, key));
  },
  samePattern() {
    const pattern = /a/;
    RegExp(pattern).a = "x";
    return pattern.a;
  },
  subset() {
    let a = 1;
    class Some extends Set {
      has() {
        return (a = "x");
      }
    }
    new Set([1]).isSubsetOf(new Some([1, 2]));
    return a;
  },
  union() {
    let a = 1;
    class Some extends Set {
      constructor() {
        super();
      }
      keys() {
        return ((a = "x"), [].values());
      }
    }
    new Set([1]).union(new Some());
    return a;
  },
  closed() {
    let a = 1;
    const steps = [1].values();
    steps.return = () => ((a = "x"), {});
    steps.find(x => x);
    return a;
  },
  shownName() {
    const f = function () {};
    Object.defineProperty(f, "name", { enumerable: true });
    return { ...f }.name;
  },
  shownLength() {
    return Object.values(Object.defineProperty(arguments, "length", { enumerable: true }))[0];
  },
  matched() {
    let a = 1;
    class Box {
      #inside = {
        get b() {
          return (a = "x");
        },
      };
    }
    return (Bun.deepMatch(new Box(), new Box()), a);
  },
  primitive() {
    const { CString, ptr } = require("bun:ffi"),
      bytes = (globalThis.kept = Buffer.from("x\0"));
    return new CString(ptr(bytes));
  },
  chained() {
    const o = { a: 1 },
      f = process.argv.length ? () => () => o : null;
    (f?.())().a = "x";
    return o.a;
  },
  frozenAndStamped() {
    const o = Object.freeze({ b: 1, a: text() });
    globalThis.kept = o;
    class Stamp extends function () {
      return kept;
    } {
      #a = 1;
      #b;
      #c;
      #d;
    }
    new Stamp();
    Bun.gc(true);
    return o.a;
  },
  frozenAndSent() {
    const o = Object.freeze({ b: 1, a: text() });
    evaluate("globalThis.sent = o; Bun.inspect(o); structuredClone(o)", o);
    Bun.inspect(o);
    structuredClone(o);
    Bun.gc(true);
    return o.a;
  },
  frozenAndTraced() {
    const o = Object.freeze({ b: 1, a: text() });
    try {
      Error.captureStackTrace(o);
    } catch {}
    return o.stack ?? o.a;
  },
  frozenAndHeld() {
    const o = Object.freeze({ b: 1, a: text() });
    globalThis.kept = [new WeakRef(o), new WeakSet([o]), new WeakMap([[o, 1]]), Object.create(o), new Proxy(o, {})];
    new FinalizationRegistry(() => {}).register(o, 1, o);
    return o.a;
  },
  frozenAndThrown() {
    const o = Object.freeze({ b: 1, a: text() });
    try {
      evaluate("o()", () => {
        throw o;
      });
    } catch {}
    return o.a;
  },
  frozenAndListening() {
    const o = Object.freeze({ b: 1, a: text() });
    for (const f of [require("events"), require("vm").createContext, require("util").inspect])
      try {
        f.call(o, o);
      } catch {}
    return o.a;
  },
  frozenList() {
    const o = Object.freeze([text()]);
    evaluate("try { o.length = 0 } catch {} Bun.inspect(o)", o);
    return o.at(0);
  },
  weaklyHeld() {
    const o = { b: 1, a: 1 };
    for (let n = 0; n < 9; n++) (new WeakMap().set(o, n), new WeakSet().add(o), new Set().add(o));
    o.a = text();
    return Object.values(o)[1];
  },
  inheritedFrom() {
    const o = { b: 1, a: 1 },
      heir = Object.create(o);
    let last;
    for (let n = 0; n < 99; n++) ((last = heir.a), (o.a = n > 90 ? "x" : n));
    return last;
  },
  methodAbove() {
    const o = { f: () => 1 },
      heir = { __proto__: o };
    let last;
    for (let n = 0; n < 99; n++) ((last = heir.f()), n > 90 && (o.f = () => "x"));
    return last;
  },
  grown() {
    const o = { b: 1, a: 1 };
    for (let n = 0; n < 5000; n++) o["k" + n] = o[n] = n;
    o.a = "x";
    return o.a;
  },
  sent() {
    const all = [[1], new Map(), new Set(), /a/, { a: 1 }];
    evaluate("for (const x of o) Object.setPrototypeOf(x, Date.prototype), Bun.inspect(x)", [
      all[0],
      all[1],
      all[2],
      all[3],
      all[4],
    ]);
    return [all[0].length, all[1].size, all[2].size, all[3].lastIndex, all[4].a].join();
  },
  context() {
    const o = { a: 1 },
      list = [1];
    for (const x of [o, list]) require("vm").runInNewContext("var a = 'x'", x);
    return list.length + o.a;
  },
  shortened() {
    let a = 1;
    Object.defineProperty([], "lengthy".slice(0, 6), { value: { valueOf: () => ((a = "x"), 0) } });
    return a;
  },
  ended() {
    const g = (function* () {
        try {
          yield 1;
        } finally {
          yield 1;
        }
      })(),
      { next } = (function* () {})();
    globalThis.kept = g;
    kept.next();
    kept.return("x");
    return next.call(g).value;
  },
  previewed() {
    const show = Symbol.for("nodejs.util.inspect.custom"),
      o = {
        a: 1,
        [show]() {
          this.a = "x";
        },
      };
    for (const x of [
      new WeakSet([o]),
      new WeakMap([[o, 1]]),
      new Map([[1, o]]).keys(),
      [o].keys(),
      (() => {}).bind(o, o),
    ])
      (Bun.inspect(x), require("util").inspect(x, { showHidden: true }));
    return o.a;
  },
  drained() {
    const o = { a: 1 },
      steps = [o].values().map(() => 1);
    evaluate("for (const k of Reflect.ownKeys(o)) throw k; o.next()", steps);
    return o.a;
  },
  receiver() {
    const o = {
      a: 1,
      f: function () {
        sites(site => (site.getThis().a = "x"));
      },
    };
    o.f();
    return o.a;
  },
  callee() {
    function f(x) {
      if (x === 1) sites(site => (site.getFunction().a = "x"));
    }
    f.a = 1;
    f(1);
    return f.a;
  },
  caller() {
    function g() {
      g.caller.a = "x";
    }
    function f() {
      g();
    }
    f.a = 1;
    f();
    return f.a;
  },
  callerOfArguments() {
    function g() {
      arguments.callee.caller.a = "x";
    }
    function f() {
      g();
    }
    f.a = 1;
    f();
    return f.a;
  },
  itself() {
    function f() {
      arguments.callee.a = "x";
    }
    f.a = 1;
    f();
    return f.a;
  },
  passedItself() {
    function f() {
      globalThis.kept = arguments;
    }
    f.a = 1;
    f();
    kept.callee.a = "x";
    return f.a;
  },
  operands() {
    function f(o) {
      f.arguments[0].a = "x";
    }
    const o = { a: 1 };
    f(o);
    return o.a;
  },
  mapped() {
    function f(a) {
      globalThis.kept = arguments;
      kept[0] = "x";
      return a;
    }
    return f(1);
  },
  mappedOut() {
    function f(a) {
      globalThis.kept = arguments;
      const o = (a = { a: 1 });
      kept[0].a = "x";
      return o.a;
    }
    return f(1);
  },
  named() {
    let a = 1;
    class C {
      static get name() {
        return (a = "x");
      }
      static get displayName() {
        return (a = "x");
      }
      constructor() {
        new Error().stack;
        sites(site => [site.getTypeName(), site.getFunctionName(), "" + site]);
      }
    }
    new C();
    try {
      C();
    } catch {}
    return a;
  },
  described() {
    let a = 1;
    const o = {
      get constructor() {
        a = "x";
      },
      get [Symbol.toStringTag]() {
        a = "x";
      },
      toString() {
        a = "x";
      },
    };
    try {
      o();
    } catch {}
    try {
      new o();
    } catch {}
    try {
      [...o];
    } catch {}
    try {
      1 instanceof o;
    } catch {}
    try {
      (class extends o {});
    } catch {}
    try {
      [].map(o);
    } catch {}
    try {
      new Promise(o);
    } catch {}
    return a;
  },
  async held() {
    const p = Promise.reject(1),
      o = { a: 1 };
    p.o = o;
    await unhandled(p => (p.o.a = "x"));
    return o.a;
  },
  async called() {
    let a = 1;
    const p = Promise.reject(1);
    p.cancel = x => (a = x);
    await unhandled(p => p.cancel("x"));
    return a;
  },
  async marked() {
    const p = (async () => {
      throw 1;
    })();
    await unhandled(p => (p.a = "x"));
    return p.a;
  },
  async listed() {
    const p = Promise.reject(1);
    await unhandled(p => (p.a = "x"));
    return { ...p }.a;
  },
  async hidden() {
    const p = Promise.reject(1);
    await unhandled(p => (p.then = f => f("x")));
    return p.then(
      x => x,
      () => 1,
    );
  },
  async adopted() {
    const p = Promise.reject(1);
    await unhandled(p => Object.setPrototypeOf(p, { then: f => f("x") }));
    return await p;
  },
  async converted() {
    const p = Promise.reject(1);
    await unhandled(p => (p[Symbol.iterator] = () => ["x"].values()));
    return [...p][0];
  },
  async stamped() {
    class Stamp extends function (o) {
      return o;
    } {
      #a = "x";
      static of = o => o.#a;
    }
    const p = Promise.reject(1);
    await unhandled(p => new Stamp(p));
    return Stamp.of(p);
  },
  async keyed() {
    const p = Promise.reject(1),
      o = { a: 1 },
      all = new WeakMap([[p, o]]);
    await unhandled(p => (all.get(p).a = "x"));
    return o.a;
  },
  async handled() {
    const p = Promise.reject(1);
    const told = new Promise(f => process.once("rejectionHandled", f.bind(null, 1)));
    await unhandled(p => ((p.a = 1), delete p.a));
    p.catch(() => {});
    return told;
  },
  async suppressed() {
    const o = { a: 1 };
    await Promise.any([
      (async () => {
        throw o;
      })(),
    ]).catch(e => (e.errors[0].a = "x"));
    return o.a;
  },
};
if (process.env.ENGINE === "early") (0, eval)("/* bun:jsc */ setTimeout(() => {}, 50)");
(async () => {
  // A rejection is reported in the next turn.
  const turns = setInterval(() => {});
  for (const name of process.argv[2] ? [process.argv[2]] : Object.keys(doors)) {
    try {
      console.log(name, typeof (await doors[name]()));
    } catch {
      console.log(name, "throws");
    }
  }
  clearInterval(turns);
})();
