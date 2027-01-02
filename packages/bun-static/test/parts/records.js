// Objects that almost, or only just, become records. Each case has types of its own, since one leak opens all of a type.

const cases = [];
const any = x => ((globalThis.passed = x), globalThis.passed);
const text = n => "text " + n;

// Missing objects and fields.
cases.push(
  n => {
    const o = n & 1 ? { a: n } : undefined;
    return o.a;
  },
  n => {
    const o = n & 1 ? { a: n } : null;
    o.a = 2;
    return o.a;
  },
  n => {
    const o = n & 1 ? { a: n } : null;
    const { a } = o;
    return a;
  },
  n => {
    const o = n & 1 ? { a: n } : null;
    return { ...o, a: 3 }.a;
  },
  n => {
    const o = n & 1 ? { a: n } : { a: 0, b: n };
    return [o.b, o.c, (o.d ??= 4)];
  },
  n => {
    const o = { a: n };
    return [o.toString === any({}).toString, o.constructor.name];
  },
  n => {
    const o = { a: n };
    o.__proto__ = { b: 1 };
    return o.b;
  },
  n => {
    const o = { a: 1, a: n };
    return o.a;
  },
  n => {
    const o = { a: n };
    delete o.a;
    return o.a;
  },
  n => {
    const o = { a: n };
    return o.a();
  },
  n => {
    const o = { a: n };
    return o();
  },
  n => {
    const o = {
      f: any(function () {
        return Object.keys(this);
      }),
      n,
    };
    return o.f();
  },
  n => {
    const o = n & 1 && { a: n };
    return [o.a, (o && 1) + 1];
  },
  n => {
    const read = () => o.a;
    if (n & 1) read();
    const o = { a: n };
    return read();
  },
  n => {
    const o = { a: { b: n } };
    return eval("JSON.stringify(o)");
  },
  n => {
    function f(o) {
      return [o.a, JSON.stringify(arguments)];
    }
    return f({ a: n });
  },
  n => {
    function f(o) {
      return [o.a, arguments[1].b];
    }
    return f({ a: n }, { b: 1 });
  },
  n => {
    try {
      throw { a: n };
    } catch (e) {
      return JSON.stringify(e);
    }
  },
  async n => (await { a: n, then: f => f({ a: 5 }) }).a,
);

// Arrays and maps.
cases.push(
  n => {
    const all = [
      { a: 1, b: 2 },
      { a: 3, b: 4 },
    ];
    return [
      all[n / 2]?.b,
      all[-0 * n].a,
      all[n - 9]?.a,
      all[n / 0]?.a,
      all[n * 2 ** 31]?.a,
      all[n * 2 ** 63]?.a,
      all[!n]?.a,
      all[null]?.a,
    ];
  },
  n => {
    const all = [{ a: 1, b: 2 }];
    return all[n].b;
  },
  n => {
    const all = [{ name: 1 }];
    return all[n & 1 ? "push" : 0].name;
  },
  n => {
    const all = [{ name: 1 }];
    return all[any(n & 1 ? "pus" : 0) + any(n & 1 ? "h" : 0)].name;
  },
  n => {
    const all = n & 1 ? [{ a: 1, b: 2 }] : null;
    all.push({ a: 2, b: 3 });
    return all.length;
  },
  n => {
    const all = n & 1 ? [{ a: 1, b: 2 }] : null;
    for (const o of all) return o.b;
  },
  n => {
    const all = [{ a: undefined, b: n }];
    return [all.pop().b, all.pop()?.b, all.shift() === undefined, all.length];
  },
  n => {
    const all = [{ a: 0, b: n }],
      first = all[0];
    while (all.length < 99) all.push({ a: 1, b: text(n) });
    first.a = text(n);
    return all[0].a;
  },
  n => {
    const all = [{ a: 0, b: n }],
      first = all[0];
    all.shift();
    all.push({ a: 1, b: 1 });
    first.a++;
    return [first.b, all[0].a];
  },
  n => {
    const all = [{ a: 0, b: n }];
    let sum = 0;
    for (const o of all) if (((sum += o.b), o.a < 5)) all.push({ a: o.a + 1, b: sum });
    return sum;
  },
  n => {
    const all = [, { a: n }];
    all[5] = { a: 1 };
    all.length = 9;
    return [...all].map(o => o?.a);
  },
  n => {
    const all = new Array(2).fill({ a: n });
    all[0].a++;
    return all[1].a;
  },
  n => [{ a: 2 }, { a: n }].sort(n & 1 ? (x, y) => x.a - y.a : undefined).map(o => o.a),
  n =>
    [{ a: 2 }, { a: n }, undefined]
      .sort((x, y) => x.a - y.a)
      .toReversed()
      .toSpliced(0, 1)
      .flatMap(o => [o.a]),
  n => [{ a: n }].map((o, i, all) => JSON.stringify(all)),
  n => {
    const o = { a: n },
      all = [{ a: n }, o];
    return [
      all.indexOf(o),
      all.lastIndexOf(o),
      all.includes({ a: n }),
      all.at(-1) === o,
      all.reduce((sum, o) => sum + o.a, 0),
    ];
  },
  n => {
    const all = new Map().set(1, { a: n }),
      out = [];
    for (const [key, o] of all) out.push(key, o.a);
    all.forEach(o => out.push(o.a));
    return [out, [...all.values()][0].a, Bun.inspect(all.keys())];
  },
  n => {
    const all = new WeakMap(),
      key = any({});
    all.set(key, { a: text(n), key });
    if (n === 7) Bun.gc(true);
    return all.get(key).a;
  },
);

// Classes.
class Traced {
  constructor(n) {
    this.a = this.where(n);
  }
  where() {
    const [, ...lines] = new Error().stack.split("\n");
    return lines.slice(0, 2).map(line => line.split("(")[0]);
  }
}
class Early {
  #a = this.read();
  #b = { x: 1 };
  read() {
    return this.#b.x;
  }
}
class Reset {
  a = (this.b = { x: 1 }).x;
  b;
}
class Shadowed {
  m() {
    return 1;
  }
  a = 1;
}
class Frozen {
  a = 1;
  get b() {
    return 2;
  }
}
class Other {
  constructor(n) {
    this.a = 1;
    if (n & 1) return { b: 2 };
  }
}
class Counted {
  static count = 0;
  static from(n) {
    return new this(n);
  }
  constructor(n) {
    this.a = n + (Counted.count++ & 1);
  }
}
class Many {
  constructor(a, b, c, d, e, f = { x: 6 }) {
    this.e = e;
    this.f = f;
  }
  sum(a, b, c, d, o) {
    return o.x + this.f.x;
  }
}
class Called {
  a = 1;
}
class Absent {
  a = 1;
}
class Targeted {
  constructor() {
    this.a = any(new.target).name;
  }
}
class Looped {
  constructor(n) {
    for (let i = 0; i <= n; i++) {
      const old = this.p;
      this.p = { x: i };
      this.p.x++;
      this.a = old?.x;
    }
  }
}
class Branded {
  #p = { x: 1, y: 2 };
  read(o) {
    return o.#p.y;
  }
  write(o) {
    o.#p.y = 3;
  }
  only(o) {
    const p = o.#p;
    any(1);
    return !!p;
  }
  static has(o) {
    return #p in o;
  }
}
class Stamped extends class {
  constructor(o) {
    return o;
  }
} {
  #p = { x: 1, y: 2 };
  static bump(o) {
    return ++o.#p.y;
  }
}
any([Branded, Stamped]);
cases.push(
  n => new Traced(n).a,
  () => new Early().read(),
  () => new Reset().b.x,
  n => {
    const o = new Shadowed();
    if (n & 1) o.m = () => 2;
    return o.m();
  },
  () => {
    const o = new Frozen();
    o.b = 1;
    return o.b;
  },
  n => new Other(n).a,
  n => Counted.from(n).a,
  n => {
    const o = new Many(1, 2, 3, 4, { x: n });
    return o.sum(1, 2, 3, 4, o.e);
  },
  n => (n & 1 ? Called() : new Called()).a,
  n => {
    const Some = n & 1 ? Absent : undefined;
    return new Some().a;
  },
  () => new Targeted().a,
  n => new Looped(n).a,
  ...["read", "write", "only"].map(
    key => n => new Branded()[key]([new Branded(), {}, null, new Proxy(new Branded(), {})][n & 3]),
  ),
  () => {
    const o = Object.freeze(new Branded());
    o.write(o);
    return [o.read(o), Branded.has(o), Branded.has({}), Reflect.ownKeys(o), Bun.inspect(o), structuredClone(o)];
  },
  n => {
    const o = new Stamped([n]);
    for (let i = 0; i < 40; i++) o[text(i)] = Stamped.bump(o);
    if (n & 1) new Stamped(o);
    return Stamped.bump(o);
  },
);

// Only a lent part keeps its owner alive, and a young value is stored through it.
function outlive(part, n) {
  if (n === 7) Bun.gc(true);
  part.x = text(n);
  for (let i = 0; i < 300; i++) any([text(i), i]);
  return [part.x, part.y];
}
const owners = [];
cases.push(n => (owners.unshift({ a: 1, part: { x: 0, y: text(n) } }), outlive(owners.pop().part, n)));

// Moves that are none.
class Unborn {
  constructor(n) {
    this.a = this.p ? 1 : 2;
    this.p = { x: n };
  }
}
cases.push(
  n => {
    const o = { k: { x: n } },
      { k } = o,
      h = { o };
    k.x++;
    return h.o.k.x;
  },
  n => {
    const shared = { x: n },
      get = () => shared,
      h = { p: get() };
    h.p.x++;
    return get().x;
  },
  n => {
    let last;
    const keep = o => void (last = o),
      o = { x: n };
    keep(o);
    const h = { o };
    h.o.x++;
    return last.x;
  },
  n => {
    let last;
    const keep = o => void (last = o),
      make = () => ({ p: { x: n } }),
      h = make();
    keep(h.p);
    h.p = { x: 9 };
    return last.x;
  },
  n => new Unborn(n).a,
);

// The frame of a coroutine holds its parameters before it has begun.
function* first(part) {
  yield part.x;
}
async function soon(part) {
  await 0;
  return part.x;
}
function* early(o, both = (any(1), { o })) {
  o.x++;
  yield both.o.x;
}
cases.push(
  n => {
    const make = () => ({ p: { x: text(n) } }),
      h = make(),
      steps = first(h.p);
    h.p = { x: 0 };
    return [...steps];
  },
  n => [...early({ x: n })],
  n => {
    const make = () => ({ p: { x: text(n) } }),
      h = make(),
      late = soon(h.p);
    h.p = { x: 0 };
    return late;
  },
);

function* second(o) {
  yield o.x;
}
cases.push(n => {
  const o = { x: n },
    steps = second(o),
    h = { o };
  h.o.x++;
  return [...steps];
});

// What could show a function or a map.
function called(o) {
  return [o.a, any(callers)()];
}
function callers() {
  const before = Error.prepareStackTrace;
  Error.prepareStackTrace = (_, sites) => [sites[1].getFunction(), sites[1].getThis()];
  const { stack } = new Error();
  return ((Error.prepareStackTrace = before), stack.map(x => typeof x));
}
cases.push(
  n => called({ a: n }),
  n => {
    const all = new WeakMap(),
      key = new Blob([]);
    all.set(key, { a: n });
    return all.get(key).a;
  },
  n => {
    const all = [];
    all[2 ** 31] = all[-1] = all[0.5] = { a: n };
    return [all[2 ** 31].a, all[-1].a, all.pop().a];
  },
);

// Promises.
const later = () => new Promise(resolve => setImmediate(resolve));
process.on("unhandledRejection", (_, promise) => promise.then(any, any));
cases.push(
  async n => {
    const inner = async () => (await later(), n & 1 ? { a: text(n) } : null);
    const outer = async () => {
      if (n & 2) return inner();
      return { a: n, b: 1 };
    };
    return (await outer()).a;
  },
  async n => {
    const promise = (async () => (await later(), { a: text(n) }))();
    const read = async () => (await promise).a;
    return [await Promise.all([read(), read(), read()]), (await promise).a];
  },
  async n => {
    const promise = (async () => ({ a: n }))();
    return [(await promise).a, await any(promise)];
  },
  async n => {
    const f = async () => {
      if (n & 1) return { a: n };
      return any(Promise.resolve({ b: 1, a: 2 }));
    };
    return (await f()).a;
  },
  async n => (await { a: n, then: resolve => resolve({ b: 1, a: 2 }) }).a,
  async n => {
    const o = { a: n };
    o.then = resolve => resolve(any({ b: 1, a: 2 }));
    return (await o).a;
  },
  async () => (await new Thenable()).a,
  async n => {
    let sum = 0;
    const f = async k => (k & 2 && (await later()), k & 1 ? { a: k } : undefined);
    for (let k = 0; k < n; k++) sum += ((await f(k))?.a ?? 0) + (await { b: k }).b;
    return sum;
  },
  async n => {
    const f = async () => (n & 1 || any(null).x, { a: n });
    const o = await f()
      .then(o => ({ b: o.a }))
      .finally(() => 1)
      .catch(() => (n & 2 ? { b: -1 } : undefined));
    return o.b;
  },
  async n => (await Promise.resolve({ a: n }).then(n & 1 ? o => ({ b: 1, a: -o.a }) : undefined)).a,
  async n =>
    (
      await Promise.resolve({ a: n })
        .then(o => (o.a & 1 || any(null).x, o))
        .then(
          o => o,
          () => any({ b: 1, a: 2 }),
        )
    ).a,
  async n => {
    const [p, q, r] = await Promise.all([(async () => ({ a: n }))(), { b: n, a: 1 }, later()]);
    return [p.a, q.a, q.b, r];
  },
  async n => {
    const all = await Promise.all([{ k: n }, { k: 1 }].map(async ({ k }) => (await later(), { a: text(k) })));
    return all.map(o => o.a);
  },
  async n =>
    (await Promise.race([new Promise(resolve => setImmediate(() => resolve({ a: 1 }))), n & 1 ? { a: 2 } : null])).a,
  async n => (await new Promise(resolve => (n & 1 ? resolve({ a: n }) : resolve()))).a,
  async n => (await new Promise(resolve => (n & 1 ? resolve({ a: n }) : any(resolve)({ b: 1, a: 2 })))).a,
  async n => {
    const promise = (async () => (n & 1 || any(null).x, { a: n }))();
    return (await later(), (await promise).a);
  },
  async n => {
    const read = async o => (await later(), o.x);
    const o = { x: n };
    const late = read(o);
    const holder = { o };
    return [++holder.o.x, await late];
  },
  async n => {
    const read = async o => (await later(), Bun.gc(false), any(Array.from({ length: 50 }, (_, k) => [k, k])), o.x[0]);
    const start = () => {
      const holder = { first: 1, o: { x: [text(n)] } };
      return read(holder.o);
    };
    return n || start();
  },
);
class Thenable {
  a = 1;
  then(resolve) {
    resolve(any({ b: 1, a: 2 }));
  }
}

// Generators.
cases.push(
  n => {
    function* all() {
      try {
        for (let k = 0; k < n; k++) yield k === 5 ? undefined : { a: text(k) };
      } finally {
        yield { a: "last" };
      }
    }
    const out = [];
    for (const o of all()) if (out.push(o.a) === 3 && n & 1) break;
    return [out, [...all()].map(o => o?.a)];
  },
  n => {
    function* all() {
      yield { a: n };
      yield* any([{ b: 1, a: 2 }]);
    }
    return [...all()].map(o => o.a);
  },
  n => {
    function* all() {
      yield { a: n };
    }
    all.prototype[Symbol.iterator] = () => any([{ b: 1, a: 2 }]).values();
    return [...all()].map(o => o.a);
  },
  n => {
    function* all() {
      yield { a: n };
    }
    return [[...all()][0].a, all().next()];
  },
  async n => {
    async function* all(o) {
      yield { a: (await o).k };
    }
    for await (const o of all({ k: n })) return o;
  },
);

// Tuples.
cases.push(
  n => {
    const f = () => (n & 1 ? [{ a: n }, text(n), undefined] : n & 2 ? null : undefined);
    const [o, , last = 3] = f();
    return [o.a, last];
  },
  n => {
    const t = n & 1 ? [n, text(n)] : null;
    return n & 2 ? t[0] : ((t[1] = 2), t[1]);
  },
  n => {
    const [a, b, c] = [{ a: n }, { a: 1 }];
    return [a.a, b.a, c];
  },
  n => {
    const [a, b, c] = n & 1 ? [{ a: n }, { a: 1 }] : [{ a: 2 }, { a: 3 }, { a: 4 }];
    return [a.a, b.a, c.a];
  },
  n => {
    const t = [{ a: n }, { b: 1, a: 2 }];
    if (n & 1) t.reverse();
    if (n & 2) t.pop();
    return [t[0].a, t[1].a];
  },
  n => {
    const t = [n & 1 ? { a: n } : null, 2];
    const [{ a }, b] = t;
    return a + b;
  },
  n => {
    const t = [undefined, n];
    const [a = (t[1] = -1), b] = t;
    return [a, b];
  },
  n => {
    const [first, ...others] = [{ a: n }, { a: 1 }];
    return [first.a, others];
  },
  n => {
    const t = [n, , n];
    return [t[1], t[2]];
  },
  n => {
    const rows = [];
    for (let k = 0; k < n; k++) rows.push([{ a: k }, text(k)]);
    let out = "";
    for (const [o, s] of rows) out += o.a++ + s;
    const [o] = rows[3];
    return out + o.a;
  },
  n => {
    const all = new Map().set(1, [n, text(n)]);
    let out = "";
    for (const [a, b] of all.values()) out += a + b;
    for (const [k, [a, b]] of all) out += k + a + b;
    return out;
  },
  n => {
    let [a, b] = [{ v: n }, { v: 1 }];
    for (let k = 0; k < n; k++) [a, b] = [b, { v: a.v + b.v }];
    return a.v;
  },
);

// Kinds and keys.
cases.push(
  n => {
    const o = n & 1 ? { a: n } : n & 2 ? null : undefined;
    return [typeof o === "object", typeof o === "number", typeof o === "function", Array.isArray(o), o?.a];
  },
  n => {
    const t = n & 1 ? [n, n] : null;
    return [typeof t === "object", Array.isArray(t), t?.[0]];
  },
  n => {
    const o = n & 1 ? { a: undefined } : n & 2 ? { b: n, ...(n & 4 && { a: 1 }) } : null;
    const before = ["a" in o, "b" in o, "c" in o];
    o.c = undefined;
    return [before, "c" in o];
  },
  n => {
    const o = n & 1 ? { a: n } : { b: n };
    const copy = { ...o, b: 1 };
    return ["a" in copy, "b" in copy, "b" in o];
  },
  n => "valueOf" in { a: n },
  n => {
    const rows = [];
    rows.push({ a: n });
    return [typeof rows[n] === "object", "a" in rows[n]];
  },
);

// Keys that are only read, and borrowers that wait.
cases.push(
  n => {
    const o = n & 1 ? { a: n } : null;
    return o.never;
  },
  n => {
    const [o, other] = [{ a: { b: n } }, { b: 1 }];
    return [(o.never ?? other).b, o.a === o.never, "never" in o, o.never?.b, n & 1 && o.never.b];
  },
  n => {
    const [o, later] = [{ a: n }, { a: 1 }];
    const before = (n & 1 ? o : later).b;
    later.b = text(n);
    return [before, (n & 2 ? o : later).b, { ...later }.b];
  },
  async n => {
    const sum = p => p.a + p.deeper.b;
    const { part } = { part: { a: n, deeper: { b: text(n) } }, more: [n] };
    await n;
    return [part.a, await sum(part), part.deeper.b];
  },
  async n => {
    const o = { part: { deeper: { b: n } } };
    Promise.resolve().then(() => void (o.part.deeper = { b: -1 }));
    const { part } = o;
    await n;
    return part.deeper.b;
  },
  n => {
    const o = any({ id: n, ...Object.fromEntries([..."abcdefghijklmnopq"].map(key => [key, text(n)])) });
    for (const key of Object.keys(o).reverse().slice(0, n)) delete o[key];
    return [{ ...o }, (o.z = o.d = 5), o];
  },
);

// A promise with a "then" of its own.
globalThis.tampered = promise =>
  Object.assign(promise, { then: f => ({ second: JSON.stringify(f(5)), first: "other" }) });
cases.push(
  async n => {
    const promise = (async () => n)();
    tampered(Promise.resolve(promise));
    const o = await promise.then(first => ({ first, second: 2 }));
    return [o.first, o.second];
  },
  async n => {
    const o = await Promise.resolve(tampered(Promise.resolve(n))).then(first => ({ first, second: 2 }));
    return [o.first, o.second];
  },
  async n => {
    const o = await (async () => ({ first: n, second: 2 }))().finally(() => tampered(Promise.resolve()));
    return [o.first, o.second];
  },
  async n => {
    const [o, other] = await Promise.all([(async () => ({ first: n }))(), tampered(Promise.resolve())]);
    return [o.first, other, (await Promise.race([tampered(Promise.resolve()), { first: n }])).first];
  },
  async n => (await Promise.resolve({ first: n, then: f => f({ other: 1, first: 2 }) })).first,
);

// Each way into and out of the built-ins that may get a record.
cases.push(
  n => [{ a: n }].flatMap(o => o),
  n => [{ a: n }].reduce((start, o) => JSON.stringify(start) + o.a, { b: n }),
  n => {
    const tuple = [n, , 1];
    const [a, b = 5] = tuple;
    return [a, b, typeof tuple[1], tuple[1] === undefined];
  },
  n => [{ a: n }, { a: 1 }].reduce((sum, o, i, all) => sum + o.a + all[i].a, ""),
  n => [{ a: n }, { a: 1 }].reduce((first, o) => JSON.stringify(first) + o.a),
  n => [{ a: n }, { a: 1 }].reduce((last, o) => o, { b: 1 }),
  n => [{ a: n }].reduce((start, o, i, all) => JSON.stringify([start, all]), { b: 1 }),
  n => [{ a: n }].flatMap((o, i, all) => all),
  n => [{ a: n }].flatMap(o => [{ b: o.a }, 1]),
  n => new Map().set({ a: n }, 1).keys().next(),
  n => any(new Map().set(1, { a: n })).get(1),
  n => new Map([[1, { b: 1, a: n }]]).set(2, { a: n, b: 2 }).get(1).a,
  n => new Map().set(1, { a: n }).set(n).get(1)?.a,
  n => [{ a: n, b: 1 }].filter((o, i, all) => all.push(any({ b: 2, a: 3 }))).pop().a,
  n => [{ a: n }, { a: 1 }].find((o, i, all) => ((all[1] = any({ b: 2, a: 3 })), i)).a,
  n => [{ a: n }, { a: 1 }].find((o, i, all) => (all.pop(), o.a > 3)).a,
  n => [{ a: n }, { a: 1 }].map((o, i, all) => all.pop())[1].a,
  n => [{ a: n }].map((...all) => JSON.stringify(all)),
  n => [{ a: n }].map(JSON.stringify),
  n => [{ a: n }].map(async o => o)[0],
  n =>
    [{ a: n }]
      .map(function* (o) {
        yield o;
      })[0]
      .next(),
  n =>
    [{ a: n }].map(
      function (o) {
        return (this ?? o).a;
      },
      { b: 1, a: 2 },
    ),
  n => {
    const all = [{ k: n }].map(({ k }) => ({ a: k, b: text(k) }));
    all.push({ a: 1, b: 2 });
    return [all.length, all[0].b, all[1].b];
  },
  n => {
    const all = [{ a: n }];
    all.constructor = {
      [Symbol.species]: function () {
        return any([]);
      },
    };
    return [all.filter(o => o.a).length, globalThis.passed];
  },
  n => {
    const all = [{ a: n }],
      other = { push: all.push, length: 0 };
    return (other.push(all[0]), JSON.stringify(other[0]));
  },
  n => {
    const all = [{ a: n }];
    all.pop = () => ({ b: 1, a: 2 });
    return all.pop().a;
  },
);

for (const [id, run] of cases.entries()) {
  const seen = new Set();
  for (let n = 0; n < 400; n++)
    try {
      seen.add(JSON.stringify(await run(n & 7)));
    } catch (e) {
      seen.add(`${e}`);
    }
  console.log(id, [...seen].join(" "));
}
