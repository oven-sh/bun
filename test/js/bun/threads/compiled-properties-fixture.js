// Reads, stores and tests of properties through the stubs for shared objects.
// Prints the name of the case if it has passed, or a table to compare with the interpreter's. Argument: the case.
import { describe } from "bun:jsc";

const hide = new WeakRef([value => value]).deref()[process.argv.length ? 0 : "x"];
const { hasOwnProperty } = Object.prototype;

const get = hide((object, key) => object[key]);
const put = hide((object, key, value) => void (object[key] = value));
const isIn = hide((object, key) => key in object);
const isOwn = hide((object, key) => hasOwnProperty.call(object, key));
const isInstance = hide((object, constructor) => object instanceof constructor);
const remove = hide((object, key) => delete object[key]);

// Plain accesses may be reordered. x64 keeps two loads or two stores in order, and a fence would only hide a short race.
const fenceWord = new Int32Array(new SharedArrayBuffer(4));
const isOrdered = process.arch === "x64";
function keepOrder() {
  if (isOrdered) return;
  Atomics.store(fenceWord, 0, 0);
  Atomics.load(fenceWord, 0);
}

function check(actual, expected) {
  if (actual !== expected) throw new Error(`${typeof actual === "object" ? "an object" : actual}, not ${expected}`);
}

// Long enough for instanceof to keep a filter. Each constructor inherits from the one before it.
function chainOfConstructors(create = Object.create) {
  let prototype = Object.prototype;
  return Array.from({ length: 6 }, () => {
    const constructor = hide(function () {});
    constructor.prototype = prototype = create(prototype);
    return constructor;
  });
}

function race(...steps) {
  const box = { isDone: false };
  const repeat = step => {
    try {
      for (let i = 0, end = performance.now() + 500; !box.isDone && (i & 15 || performance.now() < end); i++)
        step(i, box);
    } finally {
      box.isDone = true;
    }
  };
  for (const thread of steps.map(step => new Thread(repeat, step))) thread.join();
}

// One thread makes an object and uses it, until another has changed it.
function meet(make, use, change, after = () => {}) {
  const table = hide({ object: null });
  race(
    (round, box) => {
      const object = make(round);
      table.object = object;
      let turns = 0;
      do use(object, ++turns);
      while (table.object && !box.isDone);
      if (table.object) return;
      keepOrder();
      after(object, turns);
    },
    round => {
      const { object } = table;
      if (!object) return;
      change(object, round);
      keepOrder();
      table.object = null;
    },
  );
}

const names = Object.keys(Object.fromEntries(Array.from({ length: 300 }, (_, i) => ["k" + i, i])));
const symbol = Symbol("s");
const fill = (object, keys) => (keys.forEach(key => put(object, key, String(key))), object);
const parsed = () => JSON.parse('{"x":"x","y":"y"}');
const literal = () => hide({ x: "x", y: "y" });

// An ArrayStorage this long is shifted by moving its start, with the named properties in front of it.
function lengthen(array) {
  array.length = 2 ** 30;
  array.length = 0;
  for (let i = 0; i < 1100; i++) array.push(i);
  return array;
}

function Point(hasY) {
  this.x = "x";
  if (hasY) this.y = "y";
}
Point.prototype.above = "above";

function Guarded(hasY) {
  this.x = "x";
  if (hasY) this.y = "y";
}
Object.defineProperty(hide(Guarded).prototype, hide("y"), {
  get() {
    return "got " + this.x;
  },
  set(value) {
    this.x = "set " + value;
  },
});

class Instance {
  x = 1;
  get y() {
    return this.x + 1;
  }
}

const receivers = {
  parsed,
  literal,
  empty: () => ({}),
  withStorage: () => fill(parsed(), names.slice(0, 20)),
  withExtraProperties: () => fill(literal(), [...names.slice(0, 20), symbol, undefined, "", "1x"]),
  dictionary: () => fill(parsed(), names.slice(0, 140)),
  literalAsDictionary: () => fill(literal(), names.slice(0, 140)),
  afterDeletion: (object = fill(parsed(), names.slice(0, 140))) => (remove(object, "k1"), object),
  withoutPrototype: () => fill(Object.create(null), ["x", "__proto__", -1]),
  heir: () => Object.create(fill(parsed(), [1, 100000])),
  heirOfLiteral: () => Object.create(fill(literal(), [1, "k1"])),
  heirOfString: () => Object.create(new String("text")),
  heirOfProxy: () => Object.create(new Proxy({}, { get: () => "trap", has: () => true })),
  literalHeir: () => ({ __proto__: fill(parsed(), [1]), x: "own" }),
  point: () => new Point(true),
  pointWithEmptySlot: () => new Point(false),
  guarded: () => new Guarded(true),
  instance: () => new Instance(),
  frozen: () => Object.freeze(fill(literal(), [1, "k1"])),
  sealed: () => Object.seal(new Point(false)),
  notExtensible: () => Object.preventExtensions(fill(literal(), [1])),
  withElements: () => fill(parsed(), [1, 3]),
  withSparseElements: () => fill(parsed(), [1, 100000]),
  literalWithElements: () => fill(literal(), [1, 3]),
  literalWithSparseElements: () => fill(literal(), [1, 100000]),
  withDoubles: () => JSON.parse('{"0":0.5,"3":2}'),
  withGetters: () => Object.defineProperties(parsed(), { 1: { get: () => "got" }, k1: { get: () => "got" } }),
  array: () => ["a", "b", , "d"],
  doubles: () => [0.5, 1, , 2.5],
  holes: () => new Array(3),
  frozenArray: () => Object.freeze(["a", "b"]),
  arrayWithNames: () => fill(["a"], ["x", -1]),
  arrayWithOtherPrototype: () => Object.setPrototypeOf(["a", , "c"], fill(parsed(), [1, 3])),
  arguments() {
    return arguments.length ? arguments : receivers.arguments("a", "b");
  },
  view: () => new Uint8Array(2),
  map: () => new Map([[1, 2]]),
  set: () => new Set(),
  regExp: () => /a/,
  closure: () => (a, b) => a + b,
  closureWithNames: () => fill(a => a, ["x", 1]),
  stringObject: () => new String("ab"),
  string: () => "ab",
  number: () => 1.5,
  boolean: () => true,
  nothing: () => undefined,
};

const text = hide("a longer text with k19 and toString in it");
const keys = [
  ..."x y above k1 k19 missing length size valueOf __proto__ 1 2 01 1x 100000".split(" ").map(key => () => key),
  ...["", 0, 1, 2, 5, -1, 1.5, 100000, undefined, null, symbol].map(key => () => key),
  () => text.slice(19, 22),
  () => text.slice(27, 35),
  () => text.slice(2, 13),
  () => text.slice(19, 21) + text[21],
  () => text[20] + "00000",
];

const accessesByName = [
  object => object.x,
  object => object.y,
  object => object.k19,
  object => object.above,
  object => object.missing,
  object => object.length,
  object => object.size,
  object => object.name,
  object => (object.y ? "truthy" : "falsy"),
  object => "length" in object,
  object => ((object.x = 1.5), object.x),
  object => ((object.y = "new"), (object.y = null), object.x + object.y),
  object => ((object.k19 = symbol), object.k19),
  object => ((object.added = 1), (object.above = 2), Object.keys(object).slice(-4).join()),
];

function outcome(access, ...operands) {
  try {
    const value = access(...operands);
    return value === Object(value) ? typeof value : String(value);
  } catch (error) {
    return error.name;
  }
}

// Often enough for each cache to be filled and then used.
function outcomes(count, access) {
  const seen = new Set();
  for (let i = 0; i < count && !(i > 3 && seen.has("TypeError")); i++) seen.add(outcome(access));
  return [...seen].join("|");
}

function table(describe) {
  const rows = () => Object.entries(receivers).map(([name, make]) => `${name}: ${describe(make).join("; ")}`);
  console.log(new Thread(rows).join().join("\n"));
}

const kinds = [
  parsed,
  literal,
  () => fill(parsed(), names.slice(0, 12)),
  () => fill(literal(), names.slice(0, 12)),
  () => new Point(true),
];
const anyKind = round => kinds[round % kinds.length]();
const withK11 = fill(parsed(), ["k11"]);

class Published {
  static newest = null;
  constructor(delay) {
    if (delay < 0) return;
    Published.newest = this;
    for (let i = 0; i < delay; i++) hide(i);
    this.first = delay;
    this.second = null;
    this.third = true;
    this.fourth = null;
    this.fifth = delay;
    this.sixth = false;
  }
}

// The reader learns of the change by a plain read, with no poll in between. A search of this takes time and has none.
const longText = "a".repeat(1 << 20);
function seesChangeOfPrototype(makeHeir, change, use) {
  meet(
    () => {
      const prototype = parsed();
      const pair = hide({ prototype, heir: makeHeir(prototype), isChanged: false });
      for (let i = 0; i < 1000; i++) use(pair, longText.length);
      return pair;
    },
    use,
    pair => {
      change(pair.prototype);
      pair.isChanged = true;
    },
    use,
  );
}

const cases = {
  readsUnderKeys() {
    table(make => {
      const object = make();
      return keys.map(key => [get, isIn, isOwn].map(access => outcomes(70, () => access(object, key()))));
    });
  },

  storesUnderKeys() {
    table(make =>
      keys.map(key => {
        let object;
        let turns = 0;
        return outcomes(24, () => {
          if (!(turns++ & 3)) object = make();
          put(object, key(), 7);
          const stored = outcome(get, object, key());
          if (turns & 1) return stored;
          return [stored, remove(object, key()), outcome(get, object, key()), isIn(object, key())].join();
        });
      }),
    );
  },

  accessesByName() {
    table(make =>
      accessesByName.map(access => {
        let object;
        let turns = 0;
        return outcomes(600, () => access(turns++ & 15 ? object : (object = make())));
      }),
    );
  },

  restrictedObjects() {
    const accesses = [get, isIn, isOwn, put];
    for (const name of ["parsed", "literal", "dictionary", "withElements", "literalWithElements", "array"]) {
      const restricted = receivers[name]();
      Thread[hide("restrict")](restricted);
      new Thread(() => {
        for (const key of ["x", "missing", 1, 2, "1", text.slice(1, 30)]) {
          for (const access of accesses) {
            outcomes(40, () => access(receivers[name](), key));
            check(
              outcomes(4, () => access(restricted, key)),
              "ConcurrentAccessError",
            );
          }
        }
      }).join();
    }
  },

  valueBecomesAccessor() {
    const descriptor = { get: () => "k11" };
    const readByName = hide(object => {
      for (let i = 0; i < 4; i++) check(object.k11, "k11");
    });
    meet(
      round => fill(anyKind(round), ["k11"]),
      (object, turns) => (turns & 4 ? check(get(object, "k11"), "k11") : readByName(object)),
      object => Object.defineProperty(object, "k11", descriptor),
    );
  },

  // No structure comes twice, so nothing is cached.
  valueBecomesAccessorInUnknownStructure() {
    const some = names.slice(0, 24);
    meet(
      round => fill(anyKind(round & 1), ["only" + round, ...some]),
      (object, turns) => check(get(object, some[turns % 24]), some[turns % 24]),
      object => some.forEach(key => Object.defineProperty(object, key, { get: () => key })),
    );
  },

  accessorBecomesValue() {
    const getter = { get: () => "k11", configurable: true };
    const other = { get: () => "other" };
    meet(
      () => Object.defineProperty(Object.setPrototypeOf(parsed(), withK11), "k11", getter),
      (object, turns) => check(turns & 7 ? object.k11 : get(object, "k11"), "k11"),
      (object, round) => {
        if (round & 4) return Object.defineProperty(object, "k11", { value: "k11" });
        remove(object, "k11");
        Object.defineProperty(object, "other", other);
      },
    );
  },

  fieldIsDeletedWhileRead() {
    const record = { comes: hide("text"), stays: 1 };
    race(
      () => {
        delete record.comes;
        record.comes = "text";
      },
      () => {
        for (let i = 0; i < 100; i++) {
          const value = hide(record.comes);
          if (value !== undefined) check(value, "text");
        }
      },
    );
  },

  fieldIsFrozenWhileStored() {
    const table = { counter: null, last: 0 };
    function count(counter, box) {
      for (let i = 1; !box.isDone; i++) counter.count = i;
    }
    race(
      (round, box) => {
        const counter = { count: hide(0) };
        table.counter = counter;
        try {
          count(counter, box);
        } catch {}
        while (table.counter && !box.isDone);
        if (table.counter) return;
        keepOrder();
        check(counter.count, table.last);
      },
      () => {
        const { counter } = table;
        if (!counter) return;
        table.last = Object.freeze(counter).count;
        keepOrder();
        table.counter = null;
      },
    );
  },

  publishedObjectGetsFieldsInOrder() {
    const countKeys = hide(object => {
      let count = 0;
      for (const key in object) count++;
      return count;
    });
    const withoutFields = new Published(-1);
    race(
      (round, box) => {
        new Published(1000);
        while (Published.newest && !box.isDone);
      },
      () => {
        check(countKeys(withoutFields), 0);
        const object = Published.newest;
        if (!object) return;
        while (object.third === undefined);
        keepOrder();
        check(countKeys(object) >= 2, true);
        Published.newest = null;
      },
    );
  },

  publishedObjectGetsFieldFromOtherThread() {
    const table = hide({ changed: null });
    race(
      (round, box) => {
        const object = new Published(round & 1023);
        while (table.changed !== object && !box.isDone);
        if (table.changed === object) check(Object.keys(object).length, 7);
      },
      () => {
        const object = Published.newest;
        if (!object || table.changed === object) return;
        object.late = 1;
        table.changed = object;
      },
    );
  },

  bothAddToClosure() {
    let delay;
    meet(
      round => ((delay = 1 + (round % 61)), hide(() => round)),
      (closure, turns) => void (turns === delay && (closure.own = "own")),
      closure => put(closure, "foreign", "foreign"),
      (closure, turns) => {
        check(typeof closure(), "number");
        check(closure.foreign, "foreign");
        check(closure.own, turns < delay ? undefined : "own");
      },
    );
  },

  dictionaryGrows() {
    meet(
      round => fill(anyKind(round & 1), names.slice(0, 140)),
      (object, turns) => {
        check(get(object, names[turns % 140]), names[turns % 140]);
        check(isIn(object, "missing"), false);
      },
      object => {
        remove(object, "y");
        fill(object, names.slice(140));
      },
    );
  },

  // Each table counts a reference to each name.
  ownDictionariesGetSameNames() {
    const expected = names.join();
    for (let round = 0; round < 20; round++) {
      const table = Object.create(null);
      for (const name of names) table[name] = round;
      check(Object.keys(table).join(), expected);
    }
  },

  // The name of a field has no atom until something asks for it.
  fieldsAreFirstAskedForUnderComputedKeys() {
    const object = hide({ new0: 0, new1: 1, new2: 2, new3: 3, new4: 4, new5: 5, new6: 6, new7: 7, new8: 8 });
    const spellings = [n => hide("new") + n, n => ["new", n].join(""), n => ["\u20acnew", n].join("").slice(1)];
    const ask = () => {
      for (const [index, spell] of spellings.entries()) {
        check(get(object, spell(index)), index);
        check(isIn(object, spell(index + 3)), true);
        check(isOwn(object, spell(index + 6)), true);
        check(isIn(object, spell(9)), false);
      }
    };
    race(ask, ask, i => put(object, "other", i));
  },

  keysAreResolvedWhileLookedUp() {
    const object = fill(literal(), names.slice(0, 32));
    const makeKey = (_, n) => (n & 1 ? hide("the name of no property ") + n : ["\u20ack", n].join("").slice(1));
    meet(
      () => Array.from({ length: 32 }, makeKey),
      keys => keys.forEach((key, n) => check(get(object, key), n & 1 ? undefined : names[n])),
      keys => keys.forEach(key => encodeURI(key)),
    );
  },

  // A 16-bit key does not get its 8-bit atom. A stub finds the atom by the address of the key, which a later string can have.
  wideKeysComeAndGo() {
    const texts = [...names, ...names.map(name => "too long to be found by its text " + name), "12"];
    const wide = text => ("\u2014" + text + "\u2014").replace(/\u2014|\w/g, it => (it === "\u2014" ? "" : it));
    const shared = fill(parsed(), texts);
    const kept = texts.map(wide);
    const count = wide("count");
    const step = round => {
      const own = literal();
      const fresh = texts.map((_, n) => wide(texts[(n + round) % texts.length]));
      for (const key of [...fresh, ...fresh, ...kept]) {
        check(get(shared, key), key);
        check(isIn(shared, key) && isOwn(shared, key), true);
        put(own, key, key);
        check(Atomics.load(own, key), key);
      }
      check(get(own, wide("__proto__")), Object.prototype);
      for (const text of texts) check(get(own, text), text);
      for (const key of fresh) check(Reflect.set(own, key, 0) && remove(own, key), true);
      check(Object.keys(own).join(), "x,y");
      const counter = hide({ other: -1, count: 0 });
      for (let n = 0; n < 20; n += 2) {
        check(Atomics.add(counter, count, 1), n);
        check(Atomics.compareExchange(counter, count, n + 1, n + 2), n + 1);
      }
      check(counter.count, 20);
      if (round % 4 === 3) Bun.gc(true);
    };
    race(step, step);
    for (const key of [...kept, count]) check(describe(key).includes("8Bit:(0)"), true);
  },

  // Nothing but the property keeps the name, since a key this long is compared and does not become an atom.
  longNameIsDeletedAboveWhileCompared() {
    const makeKey = round => ["k".repeat(1 << 18), round].join("");
    function make(round) {
      const above = fill(parsed(), names);
      for (const name of names) remove(above, name);
      put(above, makeKey(round), 1);
      return { above, heir: Object.create(above), keys: [makeKey(round), makeKey(round), makeKey(round)] };
    }
    meet(
      round => [make(round), Bun.gc(true)][0],
      ({ heir, keys }, turns) => isIn(heir, keys[turns & 1]),
      ({ above, keys }) => remove(above, keys[2]),
      ({ heir, keys }) => check(isIn(heir, keys[0]), false),
    );
  },

  siteReadsStorageOfSeveralStructures() {
    const make = number => {
      const object = hide(new Map());
      for (let i = 0; i < number; i++) put(object, "inFront" + i, -1);
      put(object, "inStorage", number);
      return object;
    };
    const objects = [0, 1, 2].map(make);
    const read = hide(object => object.inStorage);
    const reader = i => check(read(objects[i % 3]) ?? i % 3, i % 3);
    const givePlaceAway = i => {
      const [object, next] = [objects[i % 3], make(i % 3)];
      remove(object, "inStorage");
      put(object, "inItsPlace", -1);
      objects[i % 3] = next;
    };
    race(givePlaceAway, reader, reader);
  },

  absentKeyAppearsAbove() {
    const key = hide("y2");
    seesChangeOfPrototype(
      prototype => Object.create(prototype),
      prototype => put(prototype, key, 1),
      (pair, start) => {
        if (longText.includes("b", start)) return;
        const { isChanged, heir } = pair;
        const value = heir[key];
        if (isChanged) check(value, 1);
      },
    );
  },

  absentNameAppearsAbove() {
    seesChangeOfPrototype(
      prototype => Object.create(prototype),
      prototype => put(prototype, "y2", 1),
      (pair, start) => {
        if (longText.includes("b", start)) return;
        const { isChanged, heir } = pair;
        const value = heir.y2;
        if (isChanged) check(value, 1);
      },
    );
  },

  setterAppearsAbove() {
    seesChangeOfPrototype(
      () => null,
      prototype => Object.defineProperty(prototype, "y2", { set() {} }),
      (pair, start) => {
        const heir = hide(Object.create(pair.prototype));
        if (longText.includes("b", start)) return;
        const { isChanged } = pair;
        heir.y2 = 1;
        if (isChanged) check(isOwn(heir, "y2"), false);
      },
    );
  },

  storesWhileStorageGrows() {
    const added = names.slice(12, 40);
    meet(
      (round, object = kinds[2 + (round & 1)]()) => (put(object, "k11", 0), object),
      (object, turns) => {
        check(object.k11, turns - 1);
        if (turns & 1) object.k11 = turns;
        else put(object, "k11", turns);
      },
      object => fill(object, added),
    );
  },

  // The parser gives an object no owner, so the first store of its maker meets the lock of the other thread.
  // Each structure is new, so the readers keep filling their caches. The long chain makes that slow.
  convertedWhileItGetsProperties() {
    let above = {};
    for (let i = 0; i < 40; i++) above = Object.create(above);
    const progress = { converted: {}, isOver: 0, conversions: 0 };
    function convert() {
      while (!Atomics.load(progress, "isOver")) {
        check(`${progress.converted}`, "[object Object]");
        Atomics.add(progress, "conversions", 1);
      }
    }
    const readers = [0, 1, 2].map(() => new Thread(convert));
    for (let round = 0, end = performance.now() + 2000; round < 1000 && performance.now() < end; round++) {
      const object = (progress.converted = { __proto__: above, round });
      for (const key of ["a" + (round & 63), "b" + (round >> 6), ..."cdefghij"]) {
        Object.defineProperty(object, key, { value: 0 });
        const enough = progress.conversions + (round % 16);
        for (let spins = 0; Atomics.load(progress, "conversions") < enough && spins < 1e5;) spins++;
      }
    }
    Atomics.store(progress, "isOver", 1);
    for (const reader of readers) reader.join();
  },

  bothAddProperties() {
    const own = names.slice(0, 8);
    const foreign = names.slice(8, 16);
    let delay;
    meet(
      round => ((delay = 1 + (round % 61)), round & 1 ? parsed() : new Point(false)),
      (object, turns) => {
        if (turns !== delay) return;
        object.y = "y";
        fill(object, own);
      },
      object => fill(object, foreign),
      (object, turns) => {
        if (turns < delay) return;
        check(Object.keys(object).length, 18);
        for (const key of Object.keys(object)) check(object[key], key);
      },
    );
  },

  elementsOfLiteralGrow() {
    const added = Array.from({ length: 60 }, (_, i) => 2 + i);
    meet(
      (round, object = literal()) => (put(object, 1, 0), object),
      (object, turns) => {
        check(get(object, 1), turns - 1);
        put(object, 1, turns);
      },
      object => fill(object, added),
      object => added.forEach(key => check(get(object, key), String(key))),
    );
  },

  elementsAreOverwrittenWhileJoined() {
    const words = ["a", "b".repeat(40), "\u1234\u1234", "1"];
    const values = [...words, 1, { toString: () => "a" }];
    const lists = [3, 12, 60].map(length => Array.from({ length }, () => words[0]));
    const numbers = Array.from({ length: 12 }, (_, i) => (i ? 1 : undefined));
    const cyclic = hide([1]);
    cyclic.push(cyclic);
    const withOwnIterator = Object.assign([1, 2], { [Symbol.iterator]: () => [3].values() });
    const read = round => {
      const list = lists[round % 3];
      for (const word of list.join(":").split(":")) check(words.includes(word), true);
      for (const value of new Set(list)) check(values.includes(value), true);
      check(new Uint8Array(numbers).lastIndexOf(0), 0);
      check(cyclic.join(":"), "1:");
      check(new Set(withOwnIterator).size, 1);
    };
    // A loop like this one holds the list under a shared lock.
    const overwrite = list => {
      for (let i = 0; i < 6000; i++) list[2] = values[i % 6];
    };
    race(read, read, read, round => {
      overwrite(lists[round % 3]);
      numbers[11] = round & 1 ? "1" : 1;
    });
  },

  sparseElementsAreRehashed() {
    const added = Array.from({ length: 100 }, (_, i) => 200000 + 1000 * i);
    meet(
      round => fill(anyKind(round & 1), [100000]),
      object => {
        check(get(object, 100000), "100000");
        check(isIn(object, 100000), true);
        check(isOwn(object, 100001), false);
      },
      object => fill(object, added),
    );
  },

  sparseElementsAreEnumerated() {
    const list = hide((object, visit = () => {}) => {
      const entries = [];
      for (const key in object) (entries.push(key + "=" + object[key]), visit(key));
      return entries.join();
    });
    const make = hide(() => fill(hide({ x: 1 }), [100000, 200000, 300000, 400000]));
    // Keys come and go, so each takes over the bucket of another.
    const keys = Array.from({ length: 64 }, (_, i) => String(500000 + 1000 * i));
    const rehashed = make();
    const read = (_, { key = keys[0] }) => check(get(rehashed, key) ?? key, key);
    race(
      () => check(list(rehashed).slice(0, 27), "100000=100000,200000=200000"),
      read,
      read,
      (i, box) => (fill(rehashed, [(box.key = keys[i & 63])]), remove(rehashed, box.key)),
    );

    const [changed, restricted] = [make(), make()];
    Thread[hide("restrict")](restricted);
    new Thread(() => {
      const change = () => {
        remove(changed, 200000);
        Object.defineProperty(changed, 300000, { get: () => "got" });
      };
      check(list(changed, change), "100000=100000,300000=got,400000=400000,x=1");
      for (const access of [() => list(restricted), () => get(restricted, 100000), () => get(restricted, "100000")])
        check(outcomes(4, access), "ConcurrentAccessError");
    }).join();
  },

  linkChangesAboveInstance() {
    for (const create of [
      Object.create,
      above => Object.setPrototypeOf(JSON.parse("{}"), above),
      above => Object.setPrototypeOf(new Map(), above),
    ]) {
      for (let round = 0; round < 20; round++) {
        const [before, after] = [chainOfConstructors(create), chainOfConstructors(create)];
        const object = hide(Object.create(before[5].prototype));
        const step = new Int32Array(new SharedArrayBuffer(4));
        const reader = new Thread(() => {
          for (const hasChanged of [false, true]) {
            for (let i = 0; i < 50; i++) {
              check(isInstance(object, after[0]), hasChanged);
              check(isInstance(object, before[0]), !hasChanged);
            }
            Atomics.add(step, 0, 1);
            Atomics.notify(step, 0);
            Atomics.wait(step, 0, 1);
          }
        });
        Atomics.wait(step, 0, 0);
        Object.setPrototypeOf(before[2].prototype, after[1].prototype);
        Atomics.add(step, 0, 1);
        Atomics.notify(step, 0);
        reader.join();
      }
    }
  },

  instanceChangesPrototypeWhileTested() {
    const [own, other] = [chainOfConstructors(), chainOfConstructors()];
    const [moving, staying] = [0, 1].map(() => hide(Object.setPrototypeOf({ x: 1 }, own[5].prototype)));
    const flips = new Int32Array(new SharedArrayBuffer(4));
    const writer = new Thread(() => {
      while (Atomics.add(flips, 0, 1) < 100000) {
        Object.setPrototypeOf(moving, other[5].prototype);
        Object.setPrototypeOf(moving, own[5].prototype);
      }
    });
    for (let i = 0; Atomics.load(flips, 0) < 100000; i++) {
      isInstance(moving, own[i & 1]);
      check(isInstance(staying, own[i & 1]), true);
    }
    writer.join();
  },

  arrayWithPrivateFieldsIsShifted() {
    class Queue extends Array {
      #a = "a";
      #b = names;
      #c = 3;
      isWhole() {
        return this.#a === "a" && this.#b === names && this.#c === 3;
      }
    }
    meet(
      () => lengthen(new Queue()),
      queue => check(queue.isWhole(), true),
      queue => queue.shift(),
    );
  },

  privateFieldsAreMatchedOnThreads() {
    class Box {
      #value;
      constructor(value) {
        this.#value = value;
      }
      value() {
        return this.#value;
      }
    }
    class Table extends Map {
      #value;
      constructor(value) {
        super();
        this.#value = value;
      }
      value() {
        return this.#value;
      }
    }
    const match = () => [Box, Table].map(It => [1, 2].map(value => Bun.deepMatch(new It(1), new It(value)))).join();
    check(match(), "true,false,true,false");
    check(new Thread(match).join(), "true,false,true,false");
  },

  privateFieldsAreMatchedWhilePropertiesAreAdded() {
    class Table extends Map {
      #value = 1;
      change() {
        this.#value = 2;
        return this;
      }
      value() {
        return this.#value;
      }
    }
    const box = { table: new Table(), isDone: false };
    const writer = new Thread(() => {
      for (let n = 0; !box.isDone; box.table = new Table())
        for (let i = 0; i < 5000; i++) Object.defineProperty(box.table, "k" + n++, { value: i });
    });
    const read = () => {
      for (const end = performance.now() + 1000; performance.now() < end;) {
        check(Bun.deepMatch(box.table, new Table()), true);
        check(Bun.deepMatch(new Table(), box.table), true);
        check(Bun.deepMatch(box.table, new Table().change()), false);
      }
    };
    try {
      const readers = [0, 1, 2].map(() => new Thread(read));
      read();
      for (const reader of readers) reader.join();
    } finally {
      box.isDone = true;
    }
    writer.join();
  },

  objectIsInspectedWhilePropertiesAreAdded() {
    // From here on any object is searched for private fields.
    class Failure extends Error {
      #code = 1;
      get code() {
        return this.#code;
      }
    }
    Bun.inspect(new Failure());
    const keys = Array.from({ length: 5000 }, (_, i) => "k" + i);
    const box = { object: JSON.parse("{}"), isDone: false };
    const writer = new Thread(() => {
      while (!box.isDone) {
        const object = (box.object = JSON.parse("{}"));
        for (const key of keys) Object.defineProperty(object, key, { value: 1 });
      }
    });
    for (const end = performance.now() + 1500; performance.now() < end;) Bun.inspect(box.object);
    box.isDone = true;
    writer.join();
  },

  // The second gets each name that the first has lost, as it could get the address of a name that was freed.
  objectsAreComparedWhileNamesMove() {
    class Point {
      x = 1;
    }
    const keys = ["a", "b", "c"];
    const [first, second] = [JSON.parse(`{"x":1,"b":1}`), hide(new Point())];
    put(second, "a", 1);
    const move = (object, i) => (put(object, keys[(i + 1) % 3], 1), remove(object, keys[i % 3]));
    const compare = () => check(Bun.deepEquals(first, second), false);
    race(i => (move(first, i + 1), move(second, i)), compare, compare, compare);
  },

  arrayThatIsPrototypeIsShifted() {
    const array = lengthen(fill([], ["x", "y", "z"]));
    array.shift();
    const heir = hide(Object.create(array));
    race(
      () => check(heir.y, "y"),
      () => array.unshift(array.shift()),
    );
  },

  hasInstanceGivesItsPlaceAway() {
    const [says, other] = [() => false, () => true];
    meet(
      () => hide(Object.defineProperty(function () {}, Symbol.hasInstance, { value: says, configurable: true })),
      constructor => check(isInstance(names, constructor), false),
      constructor => (remove(constructor, Symbol.hasInstance), put(constructor, "other", other)),
    );
  },

  prototypePropertyGivesItsPlaceAway() {
    const above = Object.setPrototypeOf({ prototype: Map.prototype }, Function.prototype);
    const arrow = round => hide(() => round);
    meet(
      round => Object.assign(Object.setPrototypeOf(arrow(round), above), { prototype: Set.prototype }),
      constructor => check(isInstance(names, constructor), false),
      constructor => (remove(constructor, "prototype"), put(constructor, "other", Array.prototype)),
    );
  },

  superReadsGettersOfView() {
    const view = hide(new Uint8Array(new ArrayBuffer(16), 1, 3));
    const receiver = hide(new Uint8Array(new ArrayBuffer(16), 2, 7));
    const home = {
      __proto__: view,
      read() {
        return [super.length, super.byteLength, super.byteOffset].join();
      },
    };
    new Thread(() => put(view, "x", 1)).join();
    for (let i = 0; i < 100; i++) {
      check(["length", "byteLength", "byteOffset"].map(key => get(view, key)).join(), "3,3,1");
      check(home.read.call(receiver), "7,7,2");
    }
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
export {};
