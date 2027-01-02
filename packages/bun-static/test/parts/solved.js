// @bun
// Each case changes a value behind the back of the code that reads it.
import path from "node:path";
const hide = x => (process.argv.length > 99 ? process : globalThis).Reflect.apply(y => y, null, [x]);
const text = s => s + process.argv.slice(99);
const cases = {
  setterAtBirth() {
    class A {
      constructor() {
        this.a = 1;
        this.b = 2;
      }
    }
    class B extends A {
      set a(x) {}
    }
    return [new A(), new B()].map(o => [o.a, o.b]);
  },
  lateSetterAtBirth() {
    class A {
      constructor() {
        this.a = 1;
        this.b = 2;
      }
    }
    Object.defineProperty(hide(A).prototype, "a", { set() {} });
    const o = new A();
    return [o.a, o.b];
  },
  seenEarly() {
    let early;
    class A {
      a = (early = this.b);
      b = 1;
    }
    class B {
      constructor(x) {
        if (x) this.a = 1;
        this.b = 2;
      }
    }
    return [new A().b, early, new B(1).b, new B(0).b, new B(0).a];
  },
  otherResult() {
    class A {
      constructor(o) {
        return o;
      }
    }
    class B extends A {
      #p = 1;
      q = "s";
      static read = o => o.#p;
      static write = o => (o.#p = "t");
    }
    const o = { q: 1 };
    return [new B(o) === o, o.q, B.read(o), B.write(hide(o)), B.read(o)];
  },
  foreignTarget() {
    class A {
      #p = 1;
      get p() {
        return this.#p;
      }
    }
    return Reflect.construct(A, [], class extends hide(A) {}).p;
  },
  keys() {
    const [o, list] = [{ a: 1, 1: 1, NaN: 1, null: 1, 1e21: 1 }, [1, 2]];
    ((o[0 / 0] = "n"), (o[null] = []), (o["1"] = "one"), (list["0"] = "s"));
    const p = { a: 1, b: 2 };
    return [o.NaN, o.null, o[1], o["1e+21"], list[0], delete p[text("a")], p.a, p.b];
  },
  prototypes() {
    const [a, b, c] = [{}, {}, Object.create(null)];
    ((a[text("__proto__")] = { x: 1 }), (b.__proto__ = { x: 2 }), Object.setPrototypeOf(c, { x: 3 }));
    function F() {}
    F.prototype = 1;
    return [a.x, b.x, c.x, typeof new F().valueOf, typeof {}[text("constructor")], { __proto__: 1 }.x];
  },
  lengths() {
    const [a, b, c, d] = [[1, 2], [1, "s"], [1, , 3], new Array(2)];
    ((a.length = 1), b.reverse());
    return [a[1], b[0], c[1], d[0], c.at(1), [...c], Array(1, "s")[1], [1].concat([], "s")[1]];
  },
  species() {
    const [a, other] = [[1], {}];
    a.constructor = {
      [Symbol.species]: function () {
        return other;
      },
    };
    return [a.map(x => x) === other, other[0]];
  },
  conversions() {
    let x = 1;
    const o = { valueOf: () => ((x = "s"), 1n) };
    let y = o;
    return [typeof (o * o), typeof -o, typeof ++y, typeof ~o, x, -1 >>> 0, 2 ** 31 - 1 + 1, 1 / -(0 | 0)].map(String);
  },
  lists() {
    function f(a) {
      return ((arguments[0] = "s"), [Array.isArray(arguments), [].slice.call(arguments), ...arguments]);
    }
    function g() {
      return arguments;
    }
    const rest = (a, ...more) => more[5];
    return [
      f(1, 2),
      g(...[1])[0],
      Array.isArray(g()),
      rest.apply(null, { length: 7, 6: "s" }),
      rest.bind(0, 1, 2)(3, 4, 5, 6, []),
    ];
  },
  bound() {
    function F(a) {
      this.a = a;
    }
    const G = F.bind(null, "s");
    return [new F(1).a, new G().a, new (hide(G))().a, new F(1) instanceof G, G.name, G.length];
  },
  frozen() {
    const o = Object.freeze({
      inner: { a: 1 },
      get self() {
        return this.inner;
      },
    });
    hide(o).inner.a = "s";
    return [o.inner.a, o.self.a, o.other];
  },
  descriptors() {
    const o = { a: 1, b: 2 };
    Object.defineProperties(
      o,
      Object.getOwnPropertyDescriptors({
        get a() {
          return "s" + this.b;
        },
      }),
    );
    const p = Object.defineProperty({ a: 1 }, "a", { get: undefined });
    const q = Object.defineProperty({ a: 1 }, "a", { enumerable: false });
    return [o.a, p.a, { a: "s", ...q }.a, { a: 1, ...{ [text("a")]: "t" } }.a];
  },
  symbols() {
    const [a, b] = [1, 2].map(() => Symbol());
    const o = { [a]: 1, [Symbol.for("k")]: 1 };
    o[Symbol.for(text("k"))] = "s";
    return [o[a], o[b], o[Symbol.for("k")], a.description];
  },
  generators() {
    function* g() {
      let x = 1;
      try {
        x = yield x;
        yield x;
      } finally {
        yield [x];
      }
    }
    const [a, b] = [g(), g()];
    return [a.next(), a.next("s"), a.return({}), a.next(), b.return("t"), [...g()]];
  },
  sentTwice() {
    function* g() {
      if (!(yield)) return [yield];
    }
    const steps = g();
    return [steps.next(), steps.next(false), steps.next(true)];
  },
  collections() {
    class Counted extends Map {
      set(k, v) {
        return super.set(k, [v]);
      }
    }
    const m = new Map();
    Map.prototype.set.call(hide(m), 1, "s");
    return [new Counted([[1, 1]]).get(1), new Counted().set(1, 2).get(1), m.get(1), new Uint8Array(1).subarray(1)[0]];
  },
  patterns() {
    const r = /a/g;
    r.exec = () => null;
    return [
      "a".match(r),
      /(?<n>a)|(b)/.exec("a").groups.n,
      /a/.exec("a").groups,
      "a".replace({ [Symbol.replace]: () => 1 }, ""),
      "a".split({ [Symbol.split]: () => 2 }),
    ];
  },
  handlers() {
    let x = 1;
    for (let n = 0; n < 2; n++)
      try {
        x = "s";
        hide(null).a;
        x = 2;
      } catch {
        if (n) return x;
      } finally {
        x = [x];
      }
  },
  carried() {
    const all = [];
    for (let n = 0; n < 3; n++) {
      if (n) all.push(last);
      var last = n ? "s" : n;
    }
    for (let n = 0; n < 3; n++) {
      var kept;
      if (!n) kept = "t";
      else all.push(kept);
    }
    return all;
  },
  async promises() {
    const p = Promise.resolve(1);
    p.then = f => f("s");
    const o = {};
    const late = Promise.resolve(o);
    o.then = f => f("t");
    return [
      await p,
      await (async () => p)(),
      await o,
      (await late) === o,
      await Promise.all([1, p, , o]),
      await Promise.reject([]).catch(e => e),
    ];
  },
  sliced() {
    function rest(...all) {
      return Array.prototype.slice.call(all, 1);
    }
    function listed() {
      return Array.prototype.slice.call(arguments, 2);
    }
    return [rest(1, "s")[0], rest(1, 2, 3, 4, 5, {}), listed(1, 2, [3])[0], listed().length];
  },
  answers() {
    const counts = [];
    for (let n = 0; n < 500; n++) {
      const list = [0, "s", undefined, [n]];
      counts[0] = list.flatMap((...all) => all[0]).length + list.filter((...all) => all[0]).length;
      counts[1] = [list.some((...all) => all[0]), list.findIndex((...all) => all[0]), list.map((...all) => all[0])];
    }
    return counts;
  },
  async steps() {
    async function* g() {
      return yield* [Promise.resolve("s"), 1];
    }
    const all = [];
    for await (const x of g()) all.push(x);
    return [all, await g().return(Promise.resolve("t"))];
  },
};
for (const name in cases) console.log(name, JSON.stringify(await cases[name]()));
path.extname = () => 1;
const extname = path.extname;
try {
  [].slice.call = () => "s";
  console.log([].slice.call([1]));
} catch {
  console.log("s");
}
console.log(typeof extname("a.b"));
