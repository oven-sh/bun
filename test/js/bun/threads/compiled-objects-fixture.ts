// @ts-nocheck
// Races on the objects of a compiled program. Prints the name of each case that has passed. Arguments: [case] [scale].
const scale = Number(process.argv[3] ?? 1);
const N = 4;

function same(actual: unknown, expected: unknown, what = "") {
  if (!Object.is(actual, expected)) throw new Error(`${what}: expected ${String(expected)}, got ${String(actual)}`);
}
function oneOf(actual: unknown, ...expected: unknown[]) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
function throws(name: string, fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    return same(error.name, name, String(fn));
  }
  throw new Error(`no ${name}: ${fn}`);
}

function barrier(count: number) {
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  return () => {
    const goal = (Math.floor(Atomics.add(arrived, 0, 1) / count) + 1) * count;
    for (let spins = 0, seen; (seen = Atomics.load(arrived, 0)) < goal; spins++) {
      if (spins > 2000) Atomics.wait(arrived, 0, seen, 1);
    }
  };
}
function together(...fns: (() => unknown)[]) {
  const meet = barrier(fns.length);
  return fns.map(fn => new Thread(() => (meet(), fn()))).map(thread => thread.join());
}
// Every function visits every object, and they keep in step.
function lockstep<T>(make: (i: number) => T, ...fns: ((object: T, i: number) => unknown)[]): T[] {
  const objects = Array.from({ length: 1000 * scale }, (_, i) => make(i));
  const meet = barrier(fns.length);
  let failure;
  together(
    ...fns.map(fn => () => {
      for (let i = 0; i < objects.length; i++) {
        if (i % 50 === 0) meet();
        try {
          fn(objects[i], i);
        } catch (error) {
          failure ??= error;
        }
      }
    }),
  );
  if (failure) throw failure;
  return objects;
}
// The readers run until the writer has made its turns.
function whileWriting(turns: number, write: (i: number) => unknown, ...reads: (() => unknown)[]) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  together(
    () => {
      try {
        for (let i = 0; i < turns * scale; i++) write(i);
      } finally {
        Atomics.store(done, 0, 1);
      }
    },
    ...reads.map(read => () => {
      while (!Atomics.load(done, 0)) read();
    }),
  );
}
const sortedKeys = (object: object) => Object.keys(object).sort().join();
const ordinary = (text: string) => structuredClone(JSON.parse(text));

interface Options {
  id: number;
  count?: number;
  ratio?: number;
  label?: string;
  flag?: boolean;
}
class Link {
  weight: number = 1.5;
  next: Link = this;
  name: string = "link";
}

const cases = {
  optionalFields() {
    const objects = lockstep<Options>(
      id => ({ id }),
      (o, i) => (o.count = i),
      (o, i) => (o.ratio = i + 0.5),
      o => (o.label = "x"),
      o => (o.flag = true),
    );
    objects.forEach((o, i) => {
      same(sortedKeys(o), "count,flag,id,label,ratio");
      same(`${o.count} ${o.ratio} ${o.label} ${o.flag}`, `${i} ${i + 0.5} x true`);
    });
  },

  oneFieldIsCreatedOnce() {
    const create = (o: Options) => (o.label = "x");
    const list = (o: Options) => oneOf(JSON.stringify(o), '{"id":0}', '{"id":0,"label":"x"}');
    for (const o of lockstep<Options>(() => ({ id: 0 }), create, create, create, list)) same(sortedKeys(o), "id,label");
  },

  lateFields() {
    class Late {
      id = 0;
    }
    const objects = lockstep<Late>(
      () => new Late(),
      o => {
        for (o.a0 = 0; o.a0 < 20;) o.a0++;
      },
      o => ((o.b0 = 1), (o.b1 = 1), (o.b2 = 1), (o.b3 = undefined), (o.b4 = 1), (o.b3 = 1)),
      o => ((o.c0 = 1), (o.c1 = 1), (o.c2 = 1), (o.c3 = 1), (o.c4 = 1), (o.c5 = 1), (o.c6 = 1), (o.c7 = 1)),
      o => ((o.d0 = 1), (o.d1 = 1), (o.d2 = 1), (o.d3 = 1), (o.d4 = 1), (o.d5 = 1), (o.d6 = 1), (o.d7 = 1)),
    );
    for (const o of objects)
      same(
        Object.values(o).reduce((a, b) => a + b),
        41,
      );
  },

  computedKeys() {
    const writers = Array.from({ length: N }, (_, t) => {
      const keys = ["a" + t, "b" + t, Symbol(), t, "c" + t];
      return o => {
        for (const key of keys) o[key] = 0;
        for (const key of keys) same(++o[key], 1);
      };
    });
    for (const make of [
      () => ({}),
      () => Object.create(null),
      () => ordinary("{}"),
      () => new Map(),
      () => new (class {})(),
    ]) {
      for (const o of lockstep(make, ...writers))
        same(
          Reflect.ownKeys(o)
            .map(key => o[key])
            .join(""),
          "1".repeat(5 * N),
        );
    }
  },

  dictionary() {
    for (const table of [{}, Object.create(null), ordinary("{}")] as Record<string, number>[]) {
      together(
        ...Array.from({ length: N }, (_, t) => () => {
          for (let i = 0; i < 500 * scale; i++) {
            const key = t + ":" + i;
            table[key] = i;
            oneOf(table["0:" + i], i, undefined);
            same(table[key], i);
            if (i & 1) delete table[key];
            same(key in table, !(i & 1));
          }
        }),
      );
      same(Object.keys(table).length, N * 250 * scale);
    }
  },

  globalObject() {
    globalThis.turn = 0;
    let turn = 0;
    whileWriting(
      1000,
      i => (globalThis["added" + i] = i),
      () => (same(globalThis.turn, turn), (globalThis.turn = ++turn)),
    );
  },

  deleteOutOfSight() {
    const link = new Link();
    const remove = Reflect[ordinary('"deleteProperty"')];
    whileWriting(
      100,
      () => (remove(link, "next"), remove(link, "weight"), (link.weight = 1.5), (link.next = link)),
      () => oneOf(link.next?.name, "link", undefined),
      () => oneOf(link.weight * 2, 3, NaN),
      () => ((link.next = link), oneOf({ ...link }.weight, 1.5, undefined)),
    );
    same(sortedKeys(link), "name,next,weight");
  },

  deleteInSight() {
    class Job {
      id = 0;
      owner?: Job = this;
      cost?: number = 1.5;
    }
    const job = new Job();
    whileWriting(
      5000,
      i => (delete job.owner, delete job.cost, (job.cost = 1.5), (job.owner = job)),
      () => (oneOf(job.owner?.id, 0, undefined), oneOf(job.cost * 2, 3, NaN)),
      () => {
        const { owner, cost } = job;
        (oneOf(owner, job, undefined), oneOf(cost, 1.5, undefined), oneOf({ ...job }.cost, 1.5, undefined));
      },
      () => ((job.owner = job), (job.cost = 1.5)),
    );
    same(sortedKeys(job), "cost,id,owner");
  },

  runOfStoresEndsAtFreeze() {
    class Parts {
      id = 0;
      declare a?: number;
      declare b?: number;
      declare c?: number;
    }
    const snapshots: string[] = [];
    const freeze = Reflect.get(Object, ordinary('"freeze"'));
    function fill(o: Parts, n: number) {
      o.a = n;
      o.b = n;
      o.c = n;
    }
    const objects = lockstep(
      () => new Parts(),
      o => {
        try {
          for (let n = 0; n < 200; n++) fill(o, n);
        } catch (error) {
          same(error.name, "TypeError");
        }
      },
      (o, i) => (snapshots[i] = i % 10 ? '{"id":0,"a":199,"b":199,"c":199}' : JSON.stringify(freeze(o))),
    );
    objects.forEach((o, i) => same(JSON.stringify(o), snapshots[i]));
  },

  nullishInTypedField() {
    const link = new Link();
    const values = [undefined, null];
    whileWriting(
      100000,
      i => (i & 1 ? ((link.next = link), (link.weight = 1.5)) : (link.next = link.weight = values[(i >> 1) & 1])),
      () => oneOf(link.weight + 1, 2.5, 1, NaN),
      () => oneOf(Object.assign({ name: "", weight: 0.5, next: link }, link).weight, 1.5, null, undefined),
      () => {
        try {
          same(link.next.name, "link");
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
        }
      },
    );
  },

  otherTypeInField() {
    const text = ordinary('["text"]')[0];
    const objects = lockstep<Link>(
      () => new Link(),
      (o, i) => i % 20 || Reflect.set(o, "weight", text),
      (o, i) => i % 20 || Object.defineProperty(o, "next", { get: () => o }),
      o => (oneOf(o.weight + 1, 2.5, "text1"), same(o.next, o)),
      o => (o.name = "changed"),
    );
    objects.forEach((o, i) =>
      same(`${Object.keys(o)} ${o.weight} ${o.name}`, `weight,next,name ${i % 20 ? 1.5 : text} changed`),
    );
  },

  placeIsReused() {
    const [first, second] = ordinary('["first","second"]');
    for (const make of [() => ordinary("{}"), () => ({ id: 0 })]) {
      const box = [make()];
      whileWriting(
        3000,
        () => {
          const o = (box[0] = make());
          o[first] = 1;
          Object.defineProperty(o, first, { get: () => 1, set() {}, configurable: true });
          delete o[first];
          o[second] = 2;
          same(o[second], 2);
        },
        () => oneOf(box[0].first, 1, undefined),
        () => (box[0][first] = 1),
        () => {
          const o = box[0];
          for (const key in o) oneOf(o[key], key === first ? 1 : key === second ? 2 : 0, undefined);
        },
      );
    }
  },

  firstCallOfGetter() {
    const make = (i: number) => {
      const table = ordinary('{"key":1}');
      const key = Object.keys(table)[0];
      const getters = [() => 1, () => table[key], () => one];
      const one = table.key;
      return Object.defineProperty({ table }, "value", { get: getters[i % 3] });
    };
    const box = [make(0)];
    const read = () => oneOf(box[0].value, 1, undefined);
    whileWriting(3000, i => (delete box[0].table.key, (box[0] = make(i))), read, read, read);
  },

  listsOfProperties() {
    const check = (copy: object) => {
      for (const [key, value] of Object.entries(copy)) same(value, key === "id" ? 0 : key);
    };
    lockstep<Options>(
      () => ({ id: 0 }),
      (o, i) => (
        (o["k" + (i % 7)] = "k" + (i % 7)),
        (o.label = "label"),
        Object.assign(o, { more: "more" }),
        delete o["k" + (i % 5)]
      ),
      o => (check(o), check({ ...o }), check({ other: "other", ...o })),
      o => (check(JSON.parse(JSON.stringify(o))), check(Object.assign({}, o))),
      ({ id, ...rest }) => check(rest),
    );
  },

  freeze() {
    for (let round = 0; round < 10 * scale; round++) {
      const counter = { value: 0 };
      const [stores, whenFrozen] = together(
        () => {
          let stores = 0;
          try {
            for (;;) ((counter.value = (stores + 1) | 0), stores++);
          } catch {}
          return stores | 0;
        },
        () => Object.freeze(counter).value,
      );
      same(counter.value, whenFrozen);
      same(stores, whenFrozen);
    }
  },

  prototypeCycle() {
    const pairs = lockstep(
      () => [{ a: 1 }, { b: 2 }],
      ([a, b]) => Reflect.setPrototypeOf(a, b),
      ([a, b]) => Reflect.setPrototypeOf(b, a),
      ([a]) => (oneOf(a.b, 2, undefined), same(a.missing, undefined)),
    );
    for (const [a, b] of pairs) same((Object.getPrototypeOf(a) === b) + (Object.getPrototypeOf(b) === a), 1);
  },

  privateNames() {
    class Any {
      constructor(object) {
        return object;
      }
    }
    const stamper = () =>
      class extends Any {
        #value = 0;
        static add(o) {
          return ++o.#value;
        }
        static has(o) {
          return #value in o;
        }
      };
    const classes = Array.from({ length: N }, stamper);
    for (const make of [() => ({ id: 0 }), () => new Map()]) {
      const objects = lockstep(
        make,
        ...classes.map(Stamp => o => (same(Stamp.has(o), false), new Stamp(o), same(Stamp.add(o), 1))),
      );
      for (const o of objects) for (const Stamp of classes) same(Stamp.add(o), 2);
    }
  },

  propertiesOfClosures() {
    const prototypes = [];
    const closures = lockstep(
      i =>
        function named() {
          return i;
        },
      (f, i) => i % 20 || (f.first = 1),
      (f, i) => i % 20 || ((f.second = 2), (f.prototype.seen = true)),
      (f, i) => i % 20 || prototypes.push(f.prototype),
      (f, i) => same(`${f()} ${f.name} ${f.bind(null)()}`, `${i} named ${i}`),
    );
    prototypes.forEach((prototype, i) => {
      const f = closures[i * 20];
      same(`${f.first} ${f.second} ${f.prototype === prototype} ${prototype.seen}`, "1 2 true true");
    });
  },

  methodsOfLiteralsHaveOneIdentity() {
    const seen = Array.from({ length: N }, () => []);
    const objects = lockstep(i => ({ get: () => i, twice: () => 2 * i }), ...seen.map(list => o => list.push(o.get)));
    objects.forEach((o, i) => seen.forEach(list => same(list[i], o.get)));
  },

  atomics() {
    const turns = 2000 * scale;
    const start = 2 ** 31 - turns;
    const shared = { count: 0, sum: 0.5, overflows: start | 0, head: null as object | null, big: 0n };
    shared["extra" + scale] = 0;
    together(
      ...Array.from({ length: N }, () => () => {
        for (let i = 0; i < turns; i++) {
          Atomics.add(shared, "count", 1);
          Atomics.add(shared, "sum", 0.5);
          Atomics.add(shared, "overflows", 1);
          Atomics.add(shared, "big", 1n);
          Atomics.sub(shared, "extra" + scale, 1);
          for (let next; (next = shared.head), Atomics.compareExchange(shared, "head", next, { next }) !== next;);
        }
      }),
    );
    const total = N * turns;
    let length = 0;
    for (let node = shared.head; node; node = node.next) length++;
    same(
      [shared.count, shared.sum, shared.overflows, shared.big, shared["extra" + scale], length].join(),
      [total, (total + 1) / 2, start + total, total, -total, total].join(),
    );
    throws("TypeError", () => Atomics.add(Object.freeze({ count: 0 }), "count", 1));
    throws("TypeError", () => Atomics.load(shared, "missing"));
  },

  atomicsOnEachKindOfValue() {
    const o = { integer: 2 ** 31 - 1, fraction: NaN, flag: false, text: "ab", link: null };
    together(() => {
      same(Atomics.add(o, "integer", 1), 2 ** 31 - 1);
      same(Atomics.sub(o, "integer", 2), 2 ** 31);
      same(Atomics.and(o, "integer", 7), 2 ** 31 - 2);
      same(Atomics.xor(o, "integer", 3), 6);
      same(Atomics.compareExchange(o, "integer", "5", 0), 5);
      same(Atomics.compareExchange(o, "fraction", NaN, -0), NaN);
      same(Atomics.compareExchange(o, "fraction", 0, Infinity), -0);
      same(Atomics.sub(o, "fraction", Infinity), Infinity);
      same(Atomics.exchange(o, "flag", true), false);
      same(Atomics.compareExchange(o, "text", ["a", "b"].join(""), "c"), "ab");
      same(Atomics.compareExchange(o, "link", undefined, 1), null);
      same(Atomics.store(o, "link", o), o);
      throws("TypeError", () => Atomics.add(o, "text", 1));
    });
    same(Object.values(o).join(), "5,NaN,true,c,[object Object]");
  },

  atomicsEndAtFreezeOrDelete() {
    const addUntilRefused = o => {
      try {
        for (let i = 0; i < 20; i++) Atomics.add(o, "turns", 1);
      } catch (error) {
        same(error.name, "TypeError");
      }
    };
    const seen = [];
    lockstep(
      () => ({ turns: 0 }),
      addUntilRefused,
      (o, i) => i % 50 || seen.push([o, Object.freeze(o).turns]),
    );
    for (const [o, turns] of seen) same(o.turns, turns);
    const deleted = lockstep(
      () => ({ turns: 0, stays: 1 }),
      addUntilRefused,
      o => delete o.turns,
    );
    for (const o of deleted) same(`${o.turns} ${Object.keys(o)}`, "undefined stays");
  },

  atomicsKeepPlainStores() {
    const shared = { value: 0 };
    whileWriting(
      100000,
      i => (same(shared.value, i), (shared.value = i + 1)),
      () => Atomics.or(shared, "value", 0),
      () => Atomics.add(shared, "value", 0),
    );
  },

  restrict() {
    same(Object.getPrototypeOf(ConcurrentAccessError), Error);
    const withoutElements = Thread.restrict(new Link());
    together(() => {
      throws("ConcurrentAccessError", () => (withoutElements[0] = 0));
      throws("ConcurrentAccessError", () => Object.keys(withoutElements));
      throws("ConcurrentAccessError", () => ({ ...withoutElements }));
    });

    const read = (o: Link) => o.weight;
    for (const o of [
      new Link(),
      { weight: 1.5, name: "literal" },
      structuredClone({ weight: 1.5, name: "" }),
    ] as Link[]) {
      const keys = Object.keys(o).join();
      same(Thread.restrict(o), o);
      for (let i = 0; i < 50; i++) ((o.weight = read(o) + 1), (o.added = i), (o[0] = i));
      together(() => {
        for (let i = 0; i < 20; i++) {
          for (const access of [
            () => read(o),
            () => o.added,
            () => o.missing,
            () => o[0],
            () => o["wei" + "ght".slice(0, i + 3)],
            () => (o.weight = 0),
            () => (o.other = 0),
            () => (o[0] = 0),
            () => (o[1] = 0),
            () => delete o.name,
            () => "name" in o,
            () => "missing" in o,
            () => Object.hasOwn(o, "name"),
            () => Object.keys(o),
            () => Object.values(o),
            () => Object.entries(o),
            () => Reflect.ownKeys(o),
            () => ({ ...o }),
            () => ({ first: 0, ...o }),
            () => Object.assign({}, o),
            () => Object.assign(o, { name: "" }),
            () => JSON.stringify(o),
            () => structuredClone(o),
            () => Object.getOwnPropertyDescriptor(o, "name"),
            () => Object.getOwnPropertyDescriptors(o),
            () => Object.defineProperty(o, "name", { value: "" }),
            () => Object.defineProperty(o, "fresh", { get() {} }),
            () => Object.setPrototypeOf(o, null),
            () => Object.freeze(o),
            () => Object.isFrozen(o),
            () => Object.isExtensible(o),
            () => Object.create(o).weight,
            () => Atomics.add(o, "weight", 1),
            () => Thread.restrict(o),
            () => {
              for (const key in o) return key;
            },
          ])
            throws("ConcurrentAccessError", access);
        }
      });
      same(`${Object.keys(o)} ${o.weight} ${o.added} ${o[0]}`, `0,${keys},added 51.5 49 49`);
    }
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
