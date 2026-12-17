// The build defines CASE. Each case is a program of its own, since what the compiler expects of one would cover the others.
const rounds = Number(process.argv[2] ?? 10_000);
const [key] = JSON.parse(`["lazy"]`);

function check(isRight, what) {
  if (!isRight) throw new Error(what);
}

function pause(turns, state) {
  while (turns--) Atomics.load(state, "done");
}

// `use` runs on three threads with the newest object, until every object has been changed.
function race(make, change, use) {
  const state = { current: make(), done: 0, ready: 0 };
  const objects = [state.current];
  const users = [0, 1, 2].map(
    () =>
      new Thread(() => {
        let count = 0;
        Atomics.add(state, "ready", 1);
        while (!Atomics.load(state, "done")) use(state.current, count++);
        return count;
      }),
  );
  new Thread(() => {
    while (Atomics.load(state, "ready") < users.length);
    try {
      for (let i = 0; i < rounds; i++) {
        const object = make();
        objects.push((state.current = object));
        pause(i % 200, state);
        change(object);
      }
    } finally {
      Atomics.store(state, "done", 1);
    }
  }).join();
  return { objects, uses: users.reduce((sum, thread) => sum + thread.join(), 0) };
}

const readers = {
  name: object => object.lazy === 1,
  key: object => object[key] === 1,
  loop(object) {
    let sum = 0;
    for (let i = 0; i < 8; i++) sum += object.before + object.lazy;
    return sum === 8;
  },
  in: object => !("missing" in object) && "lazy" in object && key in object,
  own: object => Object.hasOwn(object, "lazy") && object.hasOwnProperty(key),
  reflect: object => Reflect.get(object, key) === 1 && !!Object.getOwnPropertyDescriptor(object, key),
  spread: object => ({ ...object }).lazy === 1,
  rest: ({ before, ...others }) => others.lazy === 1,
  assign: object => Object.assign({}, object).lazy === 1,
  keys: object => Object.keys(object).length === 2,
  values: object => Object.values(object)[1] === 1 && Object.entries(object).length === 2,
  enumerate(object) {
    let sum = 0;
    for (const name in object) sum += object[name];
    return sum === 1;
  },
  json: object => JSON.stringify(object) === `{"before":0,"lazy":1}`,
};

function isAlwaysThere(make, change) {
  for (const [name, read] of Object.entries(readers)) race(make, change, object => check(read(object), name));
}

// Nothing is known of what comes out.
const opaque = value => Reflect[JSON.parse(`"get"`)]([value], 0);

if (CASE === "a value becomes a getter") {
  isAlwaysThere(
    () => ({ before: 0, lazy: 1 }),
    object => Object.defineProperty(object, "lazy", { get: () => 1 }),
  );
}

if (CASE === "a getter becomes a value") {
  const make = () => ({
    before: 0,
    get lazy() {
      Object.defineProperty(this, "lazy", { value: 1 });
      return 1;
    },
  });
  isAlwaysThere(make, object => object.lazy);
}

if (CASE === "an inherited value stays hidden") {
  class Shadowing {
    before = 0;
    lazy = 1;
  }
  Object.defineProperty(Shadowing.prototype, "lazy", { value: 2, writable: true });
  isAlwaysThere(
    () => new Shadowing(),
    object => Object.defineProperty(opaque(object), "lazy", { writable: false }),
  );
}

if (CASE === "an inherited setter stays hidden") {
  class Base {
    set guarded(_) {
      check(false, "the setter ran");
    }
  }
  class Derived extends Base {
    guarded = 0;
  }
  race(
    () => new Derived(),
    object => Object.defineProperties(object, { guarded: { enumerable: false } }),
    (object, count) => (object.guarded = count),
  );
}

if (CASE === "the key is computed") {
  race(
    () => ({ first: 1, second: 1 }),
    object => {
      for (const name of Object.keys(object)) Object.defineProperty(object, name, { writable: false });
    },
    object =>
      check("first" in object && Object.hasOwn(object, "second") && object.first + object.second === 2, "absent"),
  );
}

if (CASE === "a value under a computed key becomes read-only") {
  const fix = (object, name) => Object.defineProperty(object, name, { value: 1, writable: false });
  isAlwaysThere(
    () => ({ before: 0, lazy: 1 }),
    object => (fix(object, "lazy"), fix(object, "added")),
  );
}

if (CASE === "a value under a computed key becomes a getter") {
  const compute = (object, name, get) => Object.defineProperty(object, name, { get });
  const constant = (name, object, value) => compute(object, name, () => value);
  let turn = 0;
  isAlwaysThere(
    () => ({ before: 0, lazy: 1 }),
    object => constant(++turn % 2 ? "lazy" : "before", object, turn % 2),
  );
}

if (CASE === "no store follows a definition under a computed key, and none beside it is lost") {
  class Item {
    lazy = 0;
    count = 0;
  }
  const close = (item, name) => Object.defineProperty(item, name, { value: -1, writable: false, enumerable: false });
  const { objects, uses } = race(
    () => new Item(),
    object => (close(object, "lazy"), close(object, "added")),
    object => {
      Atomics.add(object, "count", 1);
      try {
        if (object.lazy >= 0) for (let turn = 0; turn < 8; turn++) object.lazy = turn;
      } catch {}
    },
  );
  for (const object of objects.slice(1)) check(object.lazy === -1 && Object.keys(object).join() === "count", "stored");
  check(objects.reduce((sum, object) => sum + object.count, 0) === uses, "an addition is lost");
}

if (CASE === "a getter is hidden on the main thread") {
  const threads = Array.from({ length: 100 }, (_, id) => {
    const info = {
      id,
      get twice() {
        return 2 * this.id;
      },
    };
    Object.defineProperty(opaque(info), "twice", { enumerable: false });
    return new Thread(() => (info.id++, info.twice === 2 * id + 2 && Object.keys(info).length === 1));
  });
  for (const thread of threads) check(thread.join(), "not hidden");
}

if (CASE === "a constructor function hides a symbol") {
  const work = () => {
    const brand = Symbol.for("brand");
    function Item(label) {
      this.label = label;
      this[brand] = true;
      Object.defineProperty(this, brand, { enumerable: false });
      Object.freeze(this);
    }
    opaque(Item);
    for (let i = 0; i < 200; i++) {
      const item = (globalThis.published = new Item(i));
      check(item[brand] && item.label === i && !item.propertyIsEnumerable(brand), "not hidden");
    }
  };
  for (const thread of [new Thread(work), new Thread(work)]) thread.join();
}

if (CASE === "the getter of a literal replaces what it has spread") {
  const source = opaque({ before: 0, lazy: 2 });
  const make = () => ({
    ...source,
    get lazy() {
      return 1;
    },
  });
  race(
    make,
    () => {},
    object => check(readers.json(object), "not replaced"),
  );
}

if (CASE === "no addition is lost") {
  const { objects, uses } = race(
    () => ({ count: 0 }),
    object => Object.defineProperty(object, "count", { enumerable: false }),
    object => Atomics.add(object, "count", 1),
  );
  check(objects.reduce((sum, object) => sum + object.count, 0) === uses, "an addition is lost");
}

if (CASE === "no store follows the definition") {
  const { objects } = race(
    () => ({ last: 0 }),
    object => Object.defineProperty(object, "last", { value: -1, writable: false }),
    object => {
      try {
        // An error takes longer than many turns.
        if (object.last >= 0) for (let count = 0; count < 8; count++) object.last = count;
      } catch {}
    },
  );
  for (const object of objects.slice(1)) check(object.last === -1, "stored");
}

if (CASE === "an instance freezes itself") {
  const work = () => {
    class Base {
      size = 0;
    }
    class InConstructor extends opaque(Base) {
      constructor() {
        super();
        this.total = 0;
        opaque(this).total++;
        Object.freeze(this);
      }
    }
    class InMethod {
      total = 0;
      close() {
        this.total++;
        return Object.freeze(this);
      }
    }
    class Below extends InMethod {}
    for (let i = 0; i < 200; i++) {
      for (const object of [
        new (opaque(InConstructor))(),
        opaque(new InMethod()).close(),
        opaque(new Below()).close(),
      ]) {
        globalThis.published = object;
        check(Object.isFrozen(object) && object.total === 1, "not frozen");
      }
    }
  };
  for (const thread of [new Thread(work), new Thread(work)]) thread.join();
}

console.log("ok");
