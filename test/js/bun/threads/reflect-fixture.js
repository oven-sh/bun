function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

const range = length => Array.from({ length }, (_, i) => i);
const steps = Number(process.env.STEPS ?? 1000);

/** Three threads call read() over and over while this one calls write() for each round. */
function race(rounds, write, read) {
  const state = new Int32Array(new SharedArrayBuffer(8));
  const [done, reads] = [0, 1];
  const readUntilDone = thread => {
    try {
      while (!Atomics.load(state, done)) read(Atomics.add(state, reads, 1), thread);
    } finally {
      Atomics.store(state, done, 1);
    }
  };
  const readers = range(3).map(thread => new Thread(readUntilDone, thread));
  try {
    for (let round = 0; round < rounds && !Atomics.load(state, done); round++) {
      const seen = round % Math.ceil(rounds / 8) ? -1 : Atomics.load(state, reads);
      while (Atomics.load(state, reads) === seen && !Atomics.load(state, done));
      write(round);
    }
  } finally {
    Atomics.store(state, done, 1);
    for (const reader of readers) reader.join();
  }
}

// Every value is a function of its key, so a reader that mixes up two shapes is caught.
const valueOf = key => (key[0] <= "9" ? +key : "value of " + key);
const keys = range(24).map(i => "k" + i);

class Instance {
  first = valueOf("first");
  second = valueOf("second");
}
const makers = [
  () => ({ first: valueOf("first"), second: valueOf("second") }),
  () => new Instance(),
  () => JSON.parse(JSON.stringify(new Instance())),
  () => structuredClone(new Instance()),
  () => Object.assign(Object.create(null), new Instance()),
];

function reshape(object, round) {
  object.late = valueOf("late");
  for (const key of keys.slice(round % 3)) object[key] = valueOf(key);
  switch (round % 6) {
    case 1:
      for (const key of keys) {
        delete object[key];
        object["new " + key] = valueOf("new " + key);
      }
      break;
    case 2:
      for (let i = 39; i >= 0; i--) object[i] = i;
      break;
    case 3:
      for (const key of keys.slice(3, 8)) Object.defineProperty(object, key, { get: () => valueOf(key), set() {} });
      break;
    case 4:
      for (let i = 0; i < 150; i++) object["d" + i] = valueOf("d" + i);
      for (let i = 0; i < 140; i++) delete object["d" + i];
      break;
    case 5:
      object[200000] = 200000;
      Object.freeze(object);
  }
}

function checkCopy(copy) {
  same(copy.first, valueOf("first"));
  same(copy.second, valueOf("second"));
  for (const key of Object.keys(copy)) same(copy[key], valueOf(key));
}

function copyWhileReshaping(...copies) {
  let object = makers[0]();
  race(
    steps / 2,
    round => reshape((object = makers[round % makers.length]()), round),
    turn => checkCopy(copies[turn % copies.length](object)),
  );
}

function copyByForIn(object) {
  const copy = {};
  for (const key in object) {
    same(key in copy, false);
    copy[key] = object[key] ?? valueOf(key);
  }
  return copy;
}

const cases = {
  "copies of an object that changes"() {
    copyWhileReshaping(
      o => ({ ...o }),
      o => ({ own: valueOf("own"), ...o }),
      ({ k3, [keys[4]]: k4, ...rest }) => rest,
      o => Object.assign({}, o),
      o => Object.assign({}, o, new Instance(), o),
      o => Object.fromEntries(Object.entries(o)),
      o => Object.fromEntries(Object.values(o).map(value => [String(value).replace("value of ", ""), value])),
      o => Object.create(null, Object.getOwnPropertyDescriptors(o)),
    );
  },

  "copies through a proxy"() {
    const fromKeys = list => {
      same(new Set(list).size, list.length);
      return Object.fromEntries(list.map(key => [key, valueOf(key)]));
    };
    copyWhileReshaping(
      o => fromKeys(Object.keys(new Proxy(o, {}))),
      o => fromKeys(Reflect.ownKeys(new Proxy(o, {}))),
      o => ({ ...new Proxy(o, {}) }),
      o => copyByForIn(new Proxy(o, {})),
    );
  },

  "for-in"() {
    copyWhileReshaping(copyByForIn, o => copyByForIn(Object.create(o)));

    const names = object => Object.keys(copyByForIn(object)).join();
    let heir = {};
    const write = round => {
      const prototype = {};
      heir = Object.create(round & 1 ? prototype : Object.create(prototype));
      heir.own = 1;
      let expected = "own";
      for (const key of keys.slice(0, 8)) {
        prototype[key] = 1;
        same(names(heir), (expected += "," + key));
      }
    };
    race(steps / 5, write, () => names(heir));
  },

  "an inherited property turns into an accessor and back"() {
    const [key] = keys;
    const prototype = makers[0]();
    prototype[key] = 1;
    const heir = Object.create(prototype);
    const readOften = () => {
      for (let i = 0; i < 1000; i++) same(typeof heir[key], "number");
    };
    const write = round => {
      Object.defineProperty(prototype, key, round & 1 ? { value: 1 } : { get: () => 2 });
      readOften();
    };
    race(steps / 10, write, readOften);
  },

  "JSON.stringify of objects"() {
    copyWhileReshaping(
      o => JSON.parse(JSON.stringify(o)),
      o => JSON.parse(JSON.stringify([o, o, o]))[2],
      o => JSON.parse(JSON.stringify([makers[0](), makers[0](), o]))[2],
      o => JSON.parse(JSON.stringify(["ሴ", o, o, o], null, 2))[3],
      o => JSON.parse(JSON.stringify([{ o }, { o }, { o }, new Date()]))[2].o,
      o => JSON.parse(JSON.stringify(o, (key, value) => value)),
    );
  },

  "JSON.stringify of arrays"() {
    let array = [];
    const write = round => {
      array = [];
      for (const value of [1, 1.5, "1", [1]]) for (let i = 0; i < 10; i++) array.push(value);
      if (round & 1) array[array.length + 2] = 1;
      array.shift();
      array.length = 3;
    };
    race(steps, write, (turn, thread) => {
      for (const copy of JSON.parse(JSON.stringify([{ array }, { array }, { array }], null, thread ? undefined : 1))) {
        for (const value of copy.array) same(value === null || value == 1 || value === 1.5, true);
      }
    });
  },

  "the keys are a snapshot"() {
    const listings = [
      o => Object.keys(o),
      o => Object.values(o),
      o => Object.entries(o),
      o => Reflect.ownKeys(o),
      o => Object.keys({ ...o }),
      o => Object.keys(Object.assign({}, o)),
      o => Object.keys(Object.getOwnPropertyDescriptors(o)),
    ];
    for (const object of [{}, structuredClone({})]) {
      const proxy = new Proxy(object, {});
      object[keys[0]] = 1;
      const write = round => {
        object[keys[(round + 1) % keys.length]] = 1;
        delete object[keys[round % keys.length]];
      };
      race(steps * 5, write, (turn, thread) => {
        const which = turn % listings.length;
        if (!listings[which](thread ? object : proxy).length)
          throw new Error(`listing ${which} of thread ${thread} is empty`);
      });
    }
  },

  "the integer keys are a snapshot"() {
    const listings = [
      o => Object.values(o),
      o => Object.entries(o).map(entry => entry[1]),
      o => Object.values({ ...o }),
      o => Object.values(Object.assign({}, o)),
      o => Object.values(Object.assign(new Instance(), o)),
      o => {
        let calls = 0;
        const copy = Object.assign(Object.defineProperty({}, 1, { set: () => calls++ }), o);
        same(calls, 1);
        return Object.values(copy);
      },
    ];
    const [early, late] = [0, 98];
    for (const box of [n => n, n => n + 0.5, n => "" + n]) {
      const objects = range(steps * 2).map(round => {
        const object = makers[round % makers.length]();
        for (let i = early + 1; i <= late + 1; i++) if (i !== late) object[i] = box(i);
        return object;
      });
      const state = { object: objects[0], fence: 0 };
      const write = round => {
        const object = Atomics.store(state, "object", objects[round]);
        // Threads share the lock of an object once they have met at it.
        for (let i = 100 + (round % 200); i--;) object[1] = box(1);
        object[early] = box(early);
        Atomics.add(state, "fence", 1);
        object[late] = box(late);
      };
      race(objects.length, write, turn => {
        const which = turn % listings.length;
        const values = listings[which](Atomics.load(state, "object"));
        if (values.includes(box(late)) && values[0] !== box(early))
          throw new Error(`listing ${which} has only the later of two keys`);
      });
      for (const object of objects) same(object[early] + object[late], box(early) + box(late));
    }
  },

  "Object.assign loses no property"() {
    const targets = range(steps).map(i => (i & 1 ? {} : structuredClone({})));
    const assignAll = thread => {
      const [a, b] = [0, 3].map(at =>
        Object.fromEntries(
          keys
            .slice(thread * 6 + at)
            .slice(0, 3)
            .map(key => [key, key]),
        ),
      );
      for (const target of targets) thread & 1 ? Object.assign(target, a, b) : Object.assign(target, { ...a, ...b });
    };
    for (const thread of range(4).map(thread => new Thread(assignAll, thread))) thread.join();
    for (const target of targets) same(keys.map(key => target[key]).join(), keys.join());
  },

  "a store through a proxy races a deletion"() {
    for (const handler of [{}, { set: (target, key, value, receiver) => Reflect.set(target, key, value, receiver) }]) {
      for (const object of [{ field: 1 }, structuredClone({})]) {
        const proxy = new Proxy(object, handler);
        for (const key of ["field", keys[0], 0]) {
          race(
            steps / 5,
            () => delete object[key],
            turn => (proxy[key] = turn % 8 ? 1 : "one"),
          );
        }
      }
    }
  },

  "traps come and go, and proxies are revoked"() {
    const traps = { get: () => 1, has: () => true, ownKeys: () => ["x"], set: () => true };
    let proxy = new Proxy({ x: 1 }, {});
    const write = () => {
      const handler = {};
      const revocable = Proxy.revocable({ x: 1 }, handler);
      proxy = revocable.proxy;
      for (const name in traps) {
        handler[name] = traps[name];
        delete handler[name];
        handler["not " + name] = 0;
        handler[name] = traps[name];
      }
      revocable.revoke();
    };
    const uses = [
      () => proxy.x === 1,
      () => "x" in proxy,
      () => Object.keys(proxy).join() === "x",
      () => Object.hasOwn(proxy, "x"),
      () => JSON.stringify(proxy) === '{"x":1}',
      () => (proxy.x = 1) === 1,
    ];
    race(steps / 5, write, turn => {
      try {
        same(uses[turn % uses.length](), true);
      } catch (error) {
        if (!/revoked/.test(error.message)) throw error;
      }
    });
  },
};

cases[process.argv[2]]();
console.log("done");
