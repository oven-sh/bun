// A model with observers: what programs usually ask of objects, functions, classes and errors.
let seed = 5,
  sum = 0;
const upTo = n => ((seed = (Math.imul(seed, 48271) + 11) | 0) >>> 9) % n;
const keep = v => void (sum = (sum * 31 + (typeof v === "number" ? v : typeof v === "string" ? v.length : v ? 1 : 0)) | 0);
const often = (n, each) => {
  for (let i = 0; i < n; i++) keep(each(i));
};
const NAMES = "id title owner state width height color parent rank note".split(" "),
  N = 20000;
const row = i => ({ id: i, title: "t" + (i & 15), owner: NAMES[i % 10], state: i % 3 });

function objects() {
  const mark = Symbol("mark"),
    base = {
      kind: "base",
      get label() {
        return this.kind + this.id;
      },
      set label(v) {
        this.kind = v;
      },
    };
  often(
    N,
    i =>
      Object.keys(row(i)).length +
      Object.values(row(i)).length +
      Object.entries(row(i)).length +
      Object.getOwnPropertyNames([i]).length +
      Object.getOwnPropertySymbols({ [mark]: i }).length,
  );
  often(
    N,
    i =>
      Object.assign({}, row(i), { x: i }).x +
      { ...row(i), ...base, [NAMES[i % 10]]: i }.id +
      Object.fromEntries([
        ["a", i],
        ["b", 2],
      ]).a +
      Object.fromEntries(new Map([["k", i]])).k,
  );
  often(
    N,
    i =>
      Object.isFrozen(Object.freeze(row(i))) +
      Object.isSealed(Object.seal(row(i))) +
      Object.isExtensible(Object.preventExtensions(row(i))) +
      Object.freeze([i, 2, 3]).length +
      Object.isFrozen(base),
  );
  often(N, i => {
    const o = Object.create(base, { id: { value: i, enumerable: true } });
    o.label = "x";
    return o.label + Object.create(null).x + Object.getPrototypeOf(o).kind + base.isPrototypeOf(o) + o.__proto__.kind;
  });
  often(N, i => {
    const o = row(i);
    Object.defineProperty(o, "hid", { value: i });
    Object.defineProperty(o, "got", { get: () => i, configurable: true });
    Object.defineProperties(o, { a: { value: 1, writable: true }, [mark]: { value: 2 } });
    return o.got + o.hid;
  });
  often(
    N,
    i =>
      Object.getOwnPropertyDescriptor(row(i), "id").value +
      Object.getOwnPropertyDescriptors(base).kind.writable +
      Object.hasOwn(row(i), NAMES[i % 10]) +
      row(i).hasOwnProperty("x") +
      row(i).propertyIsEnumerable("id") +
      (NAMES[i % 10] in row(i)),
  );
  often(N, i => {
    const o = Object.setPrototypeOf(row(i), i & 1 ? base : null);
    delete o.title;
    o[NAMES[i % 10]] = i;
    let n = 0;
    for (const k in o) n += k.length;
    return n;
  });
  often(N, i => {
    const { id, owner: who = "", missing = 4, ...rest } = row(i),
      [a, , b = 2, ...more] = [i, 1, undefined, 4, 5];
    return id + who.length + missing + rest.state + a + b + more.length;
  });
  often(
    N,
    i =>
      Object.is(i, -0) +
      Object.prototype.toString.call(i & 1 ? [] : null) +
      String(row(i)) +
      row(i).toLocaleString() +
      Object(i).valueOf() +
      new Number(i) +
      new Boolean(i) +
      row(i).a?.b +
      (row(i).c ?? 1),
  );
  const money = {
      n: 5,
      valueOf() {
        return this.n;
      },
    },
    named = { toString: () => "named" },
    both = { [Symbol.toPrimitive]: hint => (hint === "number" ? 3 : "p") };
  often(
    N,
    i =>
      money * i +
      (money > i) +
      (money + 1) +
      `${named}` +
      named +
      +both +
      both +
      `${both}` +
      (both == "p") +
      ([i] == i) +
      { named: 1 }[named],
  );
  often(
    N,
    i =>
      Symbol("s" + (i & 7)).description +
      Symbol.for(NAMES[i % 10]).toString() +
      Symbol.keyFor(Symbol.for("id")) +
      typeof Object(mark).valueOf(),
  );
  often(60, () => {
    const table = {};
    for (let k = 0; k < 600; k++) table["key" + upTo(900)] = k;
    for (let k = 0; k < 300; k++) delete table["key" + k];
    return Object.keys(table).length + Object.entries(table).length;
  });
  often(
    N / 2,
    i =>
      structuredClone({ at: new Date(i), list: [row(i)], seen: new Set([i]), by: new Map([[i, "x"]]), raw: new Uint8Array(4), why: /x/g })
        .list.length,
  );
}

function observers() {
  const log = [],
    watch = o =>
      new Proxy(o, {
        get: (t, k, r) => Reflect.get(t, k, r),
        set: (t, k, v, r) => Reflect.set(t, k, v, r),
        has: (t, k) => Reflect.has(t, k),
        deleteProperty: (t, k) => Reflect.deleteProperty(t, k),
        ownKeys: t => Reflect.ownKeys(t),
        getOwnPropertyDescriptor: (t, k) => Reflect.getOwnPropertyDescriptor(t, k),
        defineProperty: (t, k, d) => Reflect.defineProperty(t, k, d),
        getPrototypeOf: t => Reflect.getPrototypeOf(t),
        setPrototypeOf: (t, p) => Reflect.setPrototypeOf(t, p),
        isExtensible: t => Reflect.isExtensible(t),
        preventExtensions: t => Reflect.preventExtensions(t),
        apply: (t, self, args) => Reflect.apply(t, self, args),
        construct: (t, args, to) => Reflect.construct(t, args, to),
      });
  const model = watch(row(1)),
    list = watch([1, 2, 3]),
    bare = new Proxy(row(2), {}),
    Point = watch(function Point(x) {
      if (new.target) this.x = x;
      else return x;
    });
  often(
    N,
    i => (
      (model.state = i),
      model.state +
        ("id" in model) +
        delete model.none +
        Object.keys(model).length +
        (model instanceof Object) +
        JSON.stringify(model).length
    ),
  );
  often(
    N,
    i => (
      (list[i % 3] = i),
      list.push(i),
      list.pop() +
        list[1] +
        list.length +
        list.indexOf(2) +
        list.map(x => x).length +
        [...list].length +
        Array.isArray(list) +
        [].concat(list).length
    ),
  );
  often(
    N,
    i => (
      (bare.id = i),
      bare.id + bare.title.length + { ...bare }.state + Point(i) + new Point(i).x + Object.create(model).id + Object.isExtensible(model)
    ),
  );
  often(N, i => {
    const { proxy, revoke } = Proxy.revocable(row(i), {}),
      w = watch(row(i));
    revoke();
    Object.setPrototypeOf(w, null);
    Object.freeze(w);
    for (const k in w) log.length = k.length;
    return typeof proxy;
  });
  often(
    N,
    i =>
      Reflect.apply(Math.max, null, [i, 3]) +
      Reflect.construct(Date, [i]).getTime() +
      Reflect.ownKeys(row(i)).length +
      Reflect.get(row(i), "id") +
      Reflect.set({}, "a", i) +
      Reflect.has([i], 0),
  );
}

function functions() {
  function area(w, h = 2, ...more) {
    return this?.k + w * h + more.length;
  }
  function count() {
    let t = 0;
    for (let k = 0; k < arguments.length; k++) t += arguments[k];
    return t + [].slice.call(arguments, 1).length + Array.from(arguments).length + [...arguments].length;
  }
  function pass() {
    arguments[0] = 1;
    return count.apply(this, arguments);
  }
  const self = { k: 1 },
    bound = area.bind(self, 3),
    slice = Function.prototype.call.bind(Array.prototype.slice),
    args = [1, 2, 3, 4];
  often(
    N,
    i =>
      area.call(self, i) +
      area.apply(self, args) +
      area(...args) +
      area(i, ...args, i) +
      bound(i) +
      area.bind(self)(i) +
      slice(args, 1).length +
      count(i, 2) +
      pass(i, i, i),
  );
  often(
    N,
    i =>
      area.name +
      area.length +
      bound.name +
      area.toString().length +
      (() => i).name +
      new (function (x) {
        this.x = x;
      }.bind(null, i))().x +
      new Date(...[2020, i % 12]).getMonth(),
  );
  often(N / 10, i => new Function("a", "b", `return a + b * ${i & 63}`)(1, 2) + eval("i + " + (i & 31)) + (0, eval)(`${i % 500} + 1`));
  often(N, i => {
    const all = [];
    for (let k = 0; k < 4; k++) all.push(() => k + i);
    out: for (const f of all)
      for (;;) {
        if (f() & 1) continue out;
        break out;
      }
    switch (NAMES[i % 10]) {
      case "id":
        return 1;
      case "note":
        return 2;
      default:
        return all[3]();
    }
  });
}

function classes() {
  class Shape {
    static made = 0;
    static #kinds = new Set();
    #id;
    name = "shape";
    static {
      Shape.#kinds.add("shape");
    }
    constructor(id) {
      this.#id = id;
      Shape.made++;
    }
    get id() {
      return this.#id;
    }
    set id(v) {
      this.#id = this.#check(v);
    }
    #check(v) {
      return v | 0;
    }
    static is(o) {
      return #id in o;
    }
    area() {
      return 0;
    }
    get [Symbol.toStringTag]() {
      return "Shape";
    }
    toJSON() {
      return this.#id;
    }
  }
  class Box extends Shape {
    constructor(id, w) {
      super(id);
      this.w = w;
    }
    area() {
      return super.area() + this.w ** 2;
    }
    static is(o) {
      return super.is(o);
    }
  }
  class Cube extends Box {
    depth = 2;
  }
  class Stack extends Array {
    top() {
      return this[this.length - 1];
    }
  }
  class Index extends Map {
    put(v) {
      return this.set(v.id, v);
    }
  }
  class Even {
    static [Symbol.hasInstance](n) {
      return n % 2 === 0;
    }
  }
  class Later extends Promise {}
  class Bag extends Set {}
  class Plain extends Array {
    static get [Symbol.species]() {
      return Array;
    }
  }
  class Bits extends Uint8Array {}
  class Rule extends RegExp {}
  function Old(x) {
    this.x = x;
  }
  Old.prototype.get = function () {
    return this.x;
  };
  often(N, i => {
    const s = [new Shape(i), new Box(i, 2), new Cube(i, 3)][i % 3];
    s.id = i + 1;
    return s.id + s.area() + Box.is(s) + (s instanceof Box) + (i instanceof Even) + String(s) + JSON.stringify(s) + s.constructor.name;
  });
  often(N, i => {
    const s = Stack.from([i, 2]);
    s.push(3);
    return (
      s.map(x => x).top() +
      s.filter(Boolean).top() +
      s.slice(1).top() +
      s.concat(4).top() +
      new Index().put(row(i)).size +
      new Bag([i]).size +
      new Bits(3).slice().length +
      Plain.of(i).map(x => x).length
    );
  });
  often(
    N,
    i =>
      new Old(i).get() +
      Reflect.construct(Shape, [i], Cube).id +
      Reflect.construct(Old, [i]).x +
      new Rule("a").test("ba") +
      "ba".replace(new Rule("a", "g"), "x") +
      (Later.resolve(i).then() instanceof Later),
  );
  often(
    N / 4,
    i =>
      new (class extends (i & 1 ? Old : Shape) {
        static n = i;
        [NAMES[i % 10]]() {}
        #p = i;
        get p() {
          return this.#p;
        }
      })(i).p,
  );
}

function troubles() {
  class Refused extends Error {
    constructor(why, code) {
      super(why, { cause: code });
      this.name = "Refused";
    }
  }
  const deep = (n, f) => (n ? deep(n - 1, f) + 1 : f()),
    attempt = f => {
      try {
        return f();
      } catch (e) {
        return e;
      } finally {
        sum++;
      }
    };
  often(
    N,
    i =>
      attempt(() =>
        deep(i & 7, () => {
          throw i & 1 ? new Refused("no " + i, i) : i;
        }),
      ).cause,
  );
  often(
    N,
    i =>
      [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError][i % 7]("m" + i).message +
      String(new Error("x")) +
      new AggregateError([i], "all").errors.length +
      Error.isError(i),
  );
  often(
    N / 2,
    i =>
      attempt(() => null.x).message +
      attempt(() => i()).message +
      attempt(() => missing).message +
      attempt(() => new Array(-1)).name +
      attempt(() => BigInt(0.5)).name +
      attempt(() => [...i]).message,
  );
  often(N / 4, i => {
    const o = {};
    Error.captureStackTrace(o);
    return deep(i & 15, () => new Error("deep").stack.length) + o.stack.length;
  });
  often(N, i => {
    const all = new DisposableStack();
    all.defer(() => sum++);
    all.use({ [Symbol.dispose]() {} });
    all.adopt(i, keep);
    all.move().dispose();
    return all.disposed;
  });
}

for (const part of [objects, observers, functions, classes, troubles]) part();
console.log(typeof sum);
