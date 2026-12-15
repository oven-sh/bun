// Threads change the heap while it is being marked. Argument: the case.
import { Database } from "bun:sqlite";

function same(actual, expected) {
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}

function onThreads(fn) {
  const randomFrom = x => n => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) % n;
  for (const thread of [1, 2, 3, 4].map(id => new Thread(fn, randomFrom(id), id))) thread.join();
}

const leaf = number => ({ number, list: [number, "s" + number] });
function checked(value) {
  same(value.list[0], value.number);
  same(value.list[1], "s" + value.number);
  return value;
}

// Each holds one leaf. Most change their storage when they get another.
const kindsOfHolders = [
  { make: value => ({ value }), get: o => o.value, set: (o, value) => (o.value = value) },
  { make: value => next => (value = next ?? value), get: fn => fn(), set: (fn, value) => fn(value) },
  {
    make: value => [value],
    get: list => list[0],
    set(list, value, i) {
      list[0] = value;
      if (list.push(i) > 40) list.length = 1;
    },
  },
  {
    make: value => Object.assign(JSON.parse('{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1}'), { value }),
    get: o => o.value,
    set(o, value, i) {
      o["p" + (i % 37)] = i;
      if (i % 5 === 0) delete o.value;
      o.value = value;
    },
  },
  {
    make: value => new Map([[0, value]]),
    get: map => map.get(0),
    set(map, value, i) {
      if (map.size > 40) map.clear();
      map.set(i + 1, 0).set(0, value);
    },
  },
];

const kept = Symbol("kept");
class Extended {
  number = 0;
}
const moreKindsOfHolders = [
  // Outside of the object, where each holder has had other properties before.
  {
    make: value => Object.assign(new Extended(), { value }),
    get: o => o.value,
    set: (o, value, i) => ((o["p" + (i % 23)] = i), (o.value = value)),
  },
  {
    make: value => Object.assign(Array(3000).fill(null), { 2999: value }),
    get: list => list[2999],
    set: (list, value, i) => ((list[i % 2999] = { i }), (list[2999] = value)),
  },
  // In a sparse map, behind an array and behind a compiled object.
  ...[() => [], () => ({ x: 1 })].map(create => ({
    make: value => Object.assign(create(), { 500000: value }),
    get: o => o[500000],
    set: (o, value, i) => ((o[600000 + 999 * (i % 40)] = i), (o[500000] = value)),
  })),
  { make: value => ({ [kept]: value }), get: o => o[kept], set: (o, value) => (o[kept] = value) },
  {
    make: value => Object.create({ value }),
    get: o => o.value,
    set: (o, value) => Object.setPrototypeOf(o, { value }),
  },
  {
    make: value => Object.defineProperty({}, "value", { configurable: true, get: () => value }),
    get: o => o.value,
    set: (o, value) => Object.defineProperty(o, "value", { configurable: true, get: () => value }),
  },
  {
    make(value) {
      const [first, second] = [{}, {}];
      return { first, map: new WeakMap().set(first, second).set(second, value) };
    },
    get: ({ first, map }) => map.get(map.get(first)),
    set: ({ first, map }, value) => map.set(map.get(first), value),
  },
  { make: cause => new Error("", { cause }), get: error => error.cause, set: (error, value) => (error.cause = value) },
  {
    make: value => ({ iterator: [value].values() }),
    get(o) {
      const { value } = o.iterator.next();
      o.iterator = [value].values();
      return value;
    },
    set: (o, value) => (o.iterator = new Set([value]).values()),
  },
];

const wide = Buffer.alloc(3 * 98, "\u2026").toString();
const pieces = Array.from({ length: 10 }, (_, digit) => (digit + "a" + wide).toUpperCase());

const cases = {
  onlyReferenceMovesBetweenHolders() {
    onThreads(random => {
      const kindOf = index => kindsOfHolders[index % kindsOfHolders.length];
      const holders = Array.from({ length: 2000 }, (_, i) => kindOf(i).make(leaf(i)));
      for (let i = 0; i < 150_000; i++) {
        const a = random(holders.length);
        const b = random(holders.length);
        const ofA = checked(kindOf(a).get(holders[a]));
        const ofB = checked(kindOf(b).get(holders[b]));
        kindOf(a).set(holders[a], i & 3 ? ofB : leaf(i), i);
        kindOf(b).set(holders[b], ofA, i);
      }
    });
  },

  fieldsAreSwapped() {
    onThreads(random => {
      const holders = Array.from({ length: 4000 }, (_, i) => ({ item: { number: i, twice: 2 * i } }));
      // One of these uses up a marker's turn, and it puts back the rest of its batch.
      const lists = Array.from({ length: 4 }, () => Array(10_000).fill(null));
      for (let i = 0, end = performance.now() + 1000; i & 255 || performance.now() < end; i++) {
        const a = holders[random(holders.length)];
        const b = holders[random(holders.length)];
        const { item } = a;
        same(item.twice, 2 * item.number);
        a.item = b.item;
        b.item = i & 63 ? item : { number: i, twice: 2 * i };
        if (!(i & 63)) lists[random(4)][random(100)] = item;
      }
      for (const item of lists.flat()) if (item) same(item.twice, 2 * item.number);
    });
  },

  // A builder keeps long 16-bit strings as segments, in a vector that the marker reads.
  stringsAreBuilt() {
    // Each level has a builder of its own, and a pause is too short to visit them all.
    function build(depth, random) {
      const count = 1 + random(200);
      let text = "";
      for (let i = 0; i < count; i++) {
        text += pieces[i % 10];
        if (depth && i === count >> 2) build(depth - 1, random);
      }
      same(text.length, count * 100);
      if (!random(50)) same(text.at(-100), String((count - 1) % 10));
      return text;
    }
    onThreads(random => {
      for (const end = performance.now() + 1000; performance.now() < end;) build(100, random);
    });
  },

  // What a thread has allocated is kept alive by others, which start, block and end while the heap is being marked.
  referencesMoveBetweenThreads() {
    const kinds = [...kindsOfHolders, ...moreKindsOfHolders];
    const create = number => ({ kind: number % kinds.length, box: kinds[number % kinds.length].make(leaf(number)) });
    const slots = Array.from({ length: 2000 }, (_, i) => ({ holder: create(i) }));
    const read = ({ kind, box }) => checked(kinds[kind].get(box));
    const write = ({ kind, box }, value, i) => kinds[kind].set(box, value, i);
    // Whoever has taken a holder out of its slot is alone with it.
    function exchange(random, count) {
      for (let k = 0; k < count; k++) {
        const i = random(1 << 23);
        const places = [slots[random(slots.length)], slots[random(slots.length)]];
        const [a, b] = places.map((slot, at) => Atomics.exchange(slot, "holder", null) ?? create(i + at));
        const ofA = read(a);
        write(a, read(b), i);
        write(b, i & 7 ? ofA : leaf(i), i);
        for (const [at, holder] of [a, b].entries()) {
          const other = Atomics.exchange(places[at], "holder", holder);
          if (other) read(other);
        }
      }
    }
    const lock = new Lock();
    const condition = new Condition();
    const queue = [];
    let isClosed = false;
    const end = performance.now() + 500;
    onThreads((random, id) => {
      for (let turn = 0; turn < 4 || performance.now() < end; turn++) {
        exchange(random, 50);
        if (id === 1) {
          const short = [1, 2, 3].map(() => new Thread(() => (exchange(random, 20), create(random(1 << 23)))));
          for (const thread of short) read(thread.join());
        } else if (id === 2) {
          lock.hold(() => (queue.push(create(random(1 << 23))), condition.notify()));
        } else {
          const held = { value: { value: leaf(random(1 << 23)) } };
          const received = lock.hold(() => {
            while (!queue.length && !isClosed) condition.wait(lock);
            return queue.shift();
          });
          checked(held.value.value);
          if (received) read(received);
        }
      }
      if (id === 2) lock.hold(() => ((isClosed = true), condition.notifyAll()));
    });
    for (const holder of [...slots.map(slot => slot.holder), ...queue]) if (holder) read(holder);
  },

  // A store may meet the visit of its object. Then the object is left alone for some collections, or the next store would make up
  // for a lost one.
  storesMeetVisits() {
    onThreads(() => {
      const groups = Array.from({ length: 64 }, () => Array.from({ length: 30 }, (_, i) => ({ item: leaf(i) })));
      const end = performance.now() + 500;
      for (let round = 0, i = 0; round < 128 || performance.now() < end; round++) {
        for (const holder of groups.flat()) checked(holder.item);
        for (const holder of groups[round % 64]) holder.item = leaf(i++);
      }
      for (const holder of groups.flat()) checked(holder.item);
    });
  },

  // The map behind the indices grows and shrinks while other threads read it.
  sparseElementsComeAndGo() {
    const keys = Array.from({ length: 100 }, (_, i) => 200000 + 1000 * i);
    const names = keys.map(String);
    const numberOfLasting = 20;
    const fill = (object, from) => (keys.slice(from).forEach(key => (object[key] = leaf(key))), object);
    const create = [() => [], () => ({ x: 1 }), () => new Extended(), () => Object.create({ inherited: 1 })];
    const slots = create.map(make => ({ object: fill(make(), 0) }));
    const end = performance.now() + 500;
    onThreads((random, id) => {
      for (let turn = 0; turn < 4 || performance.now() < end; turn++) {
        const kind = turn % slots.length;
        const object = Atomics.load(slots[kind], "object");
        if (id === 1) {
          fill(object, numberOfLasting);
          for (const key of keys.slice(numberOfLasting)) delete object[key];
          if (!random(20)) Atomics.store(slots[kind], "object", fill(create[kind](), 0));
        } else if (id === 2) {
          let count = 0;
          for (const name in object) {
            if (!(name >= 0)) continue;
            const value = object[name];
            const isLasting = +name < keys[numberOfLasting];
            if (value || isLasting) same(checked(value).number, +name);
            if (isLasting) count++;
          }
          same(count, numberOfLasting);
        } else {
          for (let i = 0; i < 500; i++) {
            const at = random(keys.length);
            const value = object[i & 1 ? names[at] : keys[at]];
            if (value || at < numberOfLasting) same(checked(value).number, keys[at]);
          }
        }
      }
    });
  },

  // Each text is half done while its thread waits, which another native thread can take up. Some are left when their function throws.
  buildersOutliveWaits() {
    const end = performance.now() + 500;
    const isLeft = new Error();
    function build(depth, random) {
      const count = 60 + random(60);
      let text = "";
      for (let i = 0; i < count; i++) {
        text += pieces[i % 10];
        if (i !== 50) continue;
        if (depth) new Thread(buildOrLeave, depth - 1, random).join();
        if (!random(4)) throw isLeft;
      }
      same(text.length, 100 * count);
      const at = random(count);
      same(text.at(100 * at), String(at % 10));
    }
    const buildOrLeave = (depth, random) => {
      try {
        build(depth, random);
      } catch (error) {
        if (error !== isLeft) throw error;
      }
    };
    onThreads(random => {
      for (let turn = 0; turn < 4 || performance.now() < end; turn++) buildOrLeave(random(4), random);
    });
  },

  // Threads that start take over the heaps of those that have ended, but not what is kept to them.
  nativeObjectsAreKeptToTheirThreads() {
    const kinds = [
      {
        make: () => new Bun.CryptoHasher("md5"),
        use: hasher => hasher.copy().update("").digest("hex").slice(0, 4),
        result: "d41d",
      },
      { make: () => new URL("http://host/path?key=value"), use: url => url.searchParams.get("key"), result: "value" },
      { make: () => new Response("", { status: 201 }), use: response => response.status, result: 201 },
      { make: () => new TextDecoder(), use: decoder => decoder.decode(Uint8Array.of(97)), result: "a" },
      { make: () => new Database(":memory:"), use: db => db.query("select 5 as n").get().n, result: 5, isKept: true },
    ];
    const slots = Array.from({ length: 50 }, () => ({ shared: null }));
    function use(random, count, self) {
      const own = kinds.map(({ make }) => make());
      for (let i = 0; i < count; i++) {
        const { shared } = slots[random(slots.length)];
        if (shared) {
          const { kind, object, owner } = shared;
          const isRefused = kinds[kind].isKept && owner !== self;
          let result;
          try {
            result = kinds[kind].use(object);
          } catch (error) {
            if (!isRefused || error.name !== "ConcurrentAccessError") throw error;
            result = "refused";
          }
          same(result, isRefused ? "refused" : kinds[kind].result);
        }
        const kind = random(kinds.length);
        same(kinds[kind].use(own[kind]), kinds[kind].result);
        slots[random(slots.length)].shared = { kind, object: own[kind], owner: self };
      }
    }
    const end = performance.now() + 500;
    onThreads(random => {
      const self = {};
      for (let turn = 0; turn < 4 || performance.now() < end; turn++) {
        use(random, 30, self);
        for (const thread of [1, 2].map(() => new Thread(use, random, 15, {}))) thread.join();
      }
    });
  },

  cachedStructuresDie() {
    const prototypes = Array.from({ length: 16 }, (_, i) => ({ tag: i, twice: 2 * i }));
    onThreads((random, id) => {
      for (let i = 0; i < 2000; i++) {
        const name = `n${id}_${i}`;
        prototypes[random(16)] = Object.create({ tag: i, twice: 2 * i, [name]: -1 });
        const o = Object.create(prototypes[random(16)]);
        o[name] = i;
        for (let k = 0; k < 12; k++) {
          same(o.twice, 2 * o.tag);
          same(o[name], i);
          same(o.absent, undefined);
        }
        same(Object.keys(Object.assign({ z: 1 }, o, { [name.toUpperCase()]: 2 })).join(), `z,${name},N${id}_${i}`);
      }
    });
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
