// Prints the name of the case if it has passed. Arguments: case [milliseconds].
// The races are those that need an order which x86 keeps by itself. Each checks only what holds although plain accesses can be reordered.
const milliseconds = Number(process.argv[3] ?? 400);
const hide = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];

function check(condition, seen) {
  if (!condition) throw new Error(`saw ${String(seen)}`);
}

function race(...steps) {
  const state = { isDone: 0 };
  const repeat = step => {
    try {
      const end = performance.now() + milliseconds;
      for (let i = 0; i & 15 || (!Atomics.load(state, "isDone") && performance.now() < end); i++) step(i);
    } finally {
      Atomics.store(state, "isDone", 1);
    }
  };
  for (const thread of steps.map(step => new Thread(repeat, step))) thread.join();
}

function alone(make, step) {
  new Thread(() => {
    for (let round = 0; round < 100; round++) {
      const object = hide(make());
      for (let i = 0; i < 2000; i++) step(object, i);
    }
  }).join();
}

function thousandOwnLists() {
  const lists = Array.from({ length: 1000 }, (_, i) => hide([i]));
  // One that the allocator's slow path has made gets its tag when it is first changed.
  for (const list of lists) list.push(0);
  return lists;
}

const box = hide({ latest: undefined });

class Published {
  constructor(number) {
    box.latest = this;
    this.first = number;
    this.second = [number];
    this.third = number;
  }
}

// A read loads the length, the list is cut and refilled, and the read finds the new element before the new length is stored.
// If it returns that element, the next read finds it gone. A locker would end the owner's sections, so the readers rarely lock.
function refill(cut, get, append = (list, next) => list.push(next, next, next, next)) {
  const idle = { word: 0 };
  const read = () => {
    const list = box.latest;
    for (let i = 0, last = -1, wasGone = false; list && i < 200; i++) {
      const element = get(list, 22);
      check(element === undefined || (wasGone ? element > last : element >= last), element);
      if (!(wasGone = element === undefined)) last = element;
    }
  };
  const write = () => {
    const list = [];
    for (let i = 0; i < 26; i++) list.push(0);
    box.latest = list;
    for (let next = 1; next < 200; next++) {
      cut(list);
      append(list, next);
      for (let i = 0; i < 200; i++) Atomics.load(idle, "word");
    }
  };
  race(write, read, read);
}

const popFour = list => (list.pop(), list.pop(), list.pop(), list.pop());
const getBelowLength = (list, index) => (index < list.length ? list[index] : undefined);
const interpreted = source => new Function("list", "index", hide(`return ${source};`));

const cases = {
  ownArray: () =>
    alone(
      () => [],
      (list, i) => (i & 3 ? list.push(i) : (list[0] = list.pop())),
    ),
  ownMap: () =>
    alone(
      () => new Map(),
      (map, i) => map.set(i & 7, map.get(i & 3)),
    ),
  ownObject() {
    const keys = hide(["one", "two"]);
    alone(
      () => JSON.parse('{"one":1,"two":2}'),
      (object, i) => (object[keys[i & 1]] = i),
    );
  },

  listsOfAnotherThread() {
    const lists = thousandOwnLists();
    new Thread(() => {
      for (let i = 0; i < 200_000; i++) i % 2000 < 1000 ? lists[i % 1000].push(i) : lists[i % 1000].pop();
    }).join();
  },

  interpreterStoresToListsOfAnotherThread() {
    const lists = thousandOwnLists();
    new Thread(new Function("lists", hide("for (let i = 0; i < 1000; i++) lists[i][0] = -1;")), lists).join();
    for (const list of lists) check(list[0] === -1, list);
  },

  poppedElementStaysGone() {
    const read = () => {
      const list = box.latest;
      for (let i = 0, last = -1, wasGone = false; list && i < 200; i++) {
        const element = list[16];
        check(element === undefined || (wasGone ? element > last : element >= last), element);
        if (!(wasGone = element === undefined)) last = element;
      }
    };
    const write = i => {
      const list = (box.latest = [i, i, i, i, i, i, i, i, i, i, i, i, i, i, i, i, 0]);
      for (let next = 1; next < 200; next++) list.push(list.pop() + 1);
    };
    race(write, read, read);
  },

  refillAfterPop: () => refill(popFour, (list, index) => list[index]),
  refillAfterStoreOfLength: () => refill(list => (list.length = 22), getBelowLength),
  refillByStoreAtLength: () =>
    refill(
      list => (list.length = 22),
      getBelowLength,
      (list, next) => (list[22] = next),
    ),
  refillIsReadInLoop: () =>
    refill(popFour, (list, index) => {
      for (let i = 20; i < list.length; i++) {
        const element = list[i];
        if (i === index) return element;
      }
    }),
  refillIsReadByInterpreter: () => refill(popFour, interpreted("index < list.length ? list[index] : undefined")),
  refillIsReadByStub: () => refill(popFour, interpreted("index < list.length ? Reflect.get(list, index) : undefined")),
  // The interpreter leaves an index that is a double to C++.
  refillIsReadByRuntime: () => refill(popFour, interpreted("index < list.length ? list[22.0] : undefined")),

  // With 100,000 elements behind the gap, splice() moves those in front of it, and then the start of the list.
  elementsInFrontOfSpliceStay() {
    const numbers = Array.from({ length: 100_100 }, (_, i) => i);
    const sumOfTwenty = interpreted(Array(20).fill("list[index]").join(" + "));
    const idle = { word: 0 };
    box.latest = numbers;
    const read = () => {
      const sum = sumOfTwenty(box.latest, 5);
      check(sum === 100, sum);
    };
    const write = () => {
      const list = (box.latest = numbers.slice());
      Atomics.wait(idle, "word", 0, 0.2);
      list.splice(10, 1);
    };
    race(write, read, read, read);
  },

  loopsFindNoHoleBelowLength() {
    box.latest = [];
    const read = () => {
      const list = box.latest;
      const length = list.length;
      let sum = 0;
      for (let i = Math.max(0, length - 4); i < length; i++) sum += list[i];
      check(sum === Math.min(4, length), sum);
    };
    const append = () => box.latest.push(1) > 3000 && (box.latest = []);
    race(append, append, read, read);
  },

  elementsAreOfOneKindOrTheOther() {
    const read = () => {
      const element = box.latest?.[9] ?? 7;
      check(element === 7 || element === 0.5 || element.mark === 7, element);
    };
    const write = i => {
      const seven = 7 + (i >> 31);
      const list = (box.latest = [i, i, i, i, i, i, i, i, i, seven]);
      if (i & 1) list[9] = 0.5;
      list[9] = { mark: seven };
    };
    race(write, read, read);
  },

  copiesHaveValueOfEachKey() {
    const read = () => {
      const copy = { ...box.latest };
      if ("first" in copy) check(copy.first >= 0, copy.first);
      if ("second" in copy) check(copy.second[0] === copy.first, copy.second);
      if ("third" in copy) check(copy.third === copy.first, copy.third);
    };
    race(i => new Published(i), read, read);
  },

  newPropertiesAreInTheirStorage() {
    const keys = Array.from({ length: 24 }, (_, i) => "key" + i);
    const read = () => {
      const object = box.latest;
      for (let i = 0; object && i < keys.length; i++) {
        const value = object[keys[i]];
        check(value === undefined || value === keys[i], value);
      }
    };
    const write = i => {
      const object = (box.latest = i & 1 ? { i } : Object.create(null));
      for (const key of keys) object[key] = key;
    };
    race(write, read, read);
  },

  entriesAreWholeWhileTableGrows() {
    box.latest = new Map();
    const read = () => {
      let next = 0;
      for (const [key, value] of box.latest) check(key === next++ && value === key + 1000, [key, value]);
    };
    const write = () => {
      const map = new Map().set(0, 1000);
      // The first walk locks, which would take the table from its owner.
      for (const entry of map) box.latest = entry && map;
      for (let key = 1; key < 40; key++) map.set(key, key + 1000);
    };
    race(write, read, read);
  },

  closureIsCalledWhileItGetsProperty() {
    const make = number => (number & 1 ? () => number | 1 : () => number * 2 + 1);
    const holder = { closure: make(0) };
    const name = hide("name" + process.argv.length);
    const call = () => {
      const closure = holder.closure;
      for (let i = 0; i < 8; i++) check(closure() & 1 && closure.length === 0, closure);
    };
    race(i => Reflect.set(hide((holder.closure = make(i))), name, i), call, call);
  },

  storesToRowsSurviveTheirGrowth() {
    const add = rows => {
      for (let i = 0; i < rows.length; i++) rows[i][1] += 1;
    };
    const write = i => {
      const rows = (box.latest = Array.from({ length: 16 }, () => [i, 0]));
      for (let turn = 0; turn < 500; turn++) add(rows);
      for (const row of rows) check(row[1] === 500, row[1]);
    };
    race(write, i => box.latest?.[i & 15].push(i, i, i) > 200 && (box.latest = undefined));
  },

  // The reverser wins nearly every race for the lock. It gives up after 300 reversals for each search.
  searchesGetPastLoopThatLocks() {
    const searches = 300_000;
    const state = { step: 0, list: [box] };
    const reverser = new Thread(() => {
      Atomics.store(state, "step", 1);
      let rounds = 0;
      for (; rounds < searches && Atomics.load(state, "step") === 1; rounds++)
        for (let i = 0; i < 300; i++) state.list.reverse();
      return rounds;
    });
    while (!Atomics.load(state, "step"));
    for (let i = 0, random = 1; i < searches; i++) {
      for (let k = 0; k < 100; k++) random = (Math.imul(random, 1664525) + 1) | 0;
      if (i % 50 === 0) state.list = [box, 1, 2, 3, 4, 5, 6, 7];
      check(state.list.includes(box), random);
    }
    Atomics.store(state, "step", 2);
    check(reverser.join() < searches, "the searches starve");
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
