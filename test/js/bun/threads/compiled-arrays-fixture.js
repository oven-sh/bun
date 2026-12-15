// Each case prints its name if nothing went wrong. The same file runs interpreted and compiled.
"use strict";
const THREADS = 4;
const SCALE = Number(process.env.SCALE ?? 1);

function check(condition, what) {
  if (!condition) throw new Error(what);
}

function together(...bodies) {
  const gate = { waiting: bodies.length };
  const threads = bodies.map(
    (body, id) =>
      new Thread(() => {
        Atomics.sub(gate, "waiting", 1);
        Atomics.notify(gate, "waiting");
        for (let left; (left = Atomics.load(gate, "waiting")); ) Atomics.wait(gate, "waiting", left);
        return body(id);
      }),
  );
  return threads.map(thread => thread.join());
}

const onEachThread = body => together(...Array.from({ length: THREADS }, () => body));

// The readers go on for as long as the writer does.
function whileWriting(writer, ...readers) {
  const state = { done: false };
  together(
    () => {
      try {
        writer();
      } finally {
        Atomics.store(state, "done", true);
      }
    },
    ...readers.map(reader => () => {
      do reader();
      while (!Atomics.load(state, "done"));
    }),
  );
}

function checkEachOnce(values, count) {
  check(values.length === count, `${values.length} values, not ${count}`);
  const seen = new Uint8Array(count);
  for (const value of values) check(seen[value]++ === 0, `${value} is wrong or there twice`);
}

class Item {
  constructor(id) {
    this.id = id;
    this.text = "item " + id;
  }
}
function checkItem(item) {
  check(item === undefined || (item instanceof Item && item.text === "item " + item.id), "a broken item");
}

let garbage;

function stepAround(list, size, mostTurns, box) {
  let turns = 0;
  for (let i = 0; turns < mostTurns && !box.isMoved; turns++) {
    list[i] += 1;
    if (++i === size) i = 0;
  }
  return turns;
}

const cases = {
  fill() {
    const count = 20_000 * SCALE;
    const results = new Array(count);
    // The storage goes from integers to doubles to objects under the writers.
    const valueAt = i => (i < count / 3 ? i : i < (2 * count) / 3 ? i + 0.5 : { i });
    onEachThread(id => {
      for (let i = id; i < count; i += THREADS) results[i] = valueAt(i);
    });
    for (let i = 0; i < count; i++) check(Math.floor(results[i]?.i ?? results[i]) === i, `lost ${i}`);
  },

  grow() {
    const count = 20_000 * SCALE;
    const results = [];
    onEachThread(id => {
      for (let i = id; i < count; i += THREADS) results[i] = i;
    });
    checkEachOnce(results, count);
  },

  push() {
    const each = 5_000 * SCALE;
    const items = [];
    const pairs = [];
    onEachThread(id => {
      for (let i = 0; i < each; i++) {
        const item = new Item(id * each + i);
        check(items[items.push(item) - 1] === item, "push() gave another length");
        if (i % 2) pairs.push(item, item);
        else pairs.push(...[item, item].slice());
      }
    });
    checkEachOnce(
      items.map(item => item.id),
      THREADS * each,
    );
    check(pairs.length === 2 * items.length, "lost a pair");
    for (let i = 0; i < pairs.length; i += 2) check(pairs[i] === pairs[i + 1], "a pair was split");
  },

  take() {
    const each = 3_000 * SCALE;
    const queue = [];
    const taken = onEachThread(id => {
      const mine = [];
      for (let i = 0; i < each; i++) {
        if (i % 5) queue.push(id * each + i);
        else queue.unshift(id * each + i);
        if (i % 8 === 0) continue;
        const value = i % 3 === 0 ? queue.pop() : i % 3 === 1 ? queue.shift() : queue.splice(1, 1)[0];
        if (value !== undefined) mine.push(value);
      }
      return mine;
    });
    checkEachOnce(queue.concat(...taken), THREADS * each);
  },

  readWhileShrinking() {
    const items = [];
    const checkAll = (...all) => all.forEach(checkItem);
    const inTailPosition = [f => f(...items), f => f.apply(null, items), f => f(items.at(0))];
    class Checked {
      constructor(...all) {
        all.forEach(checkItem);
      }
    }
    whileWriting(
      () => {
        for (let round = 0; round < 150 * SCALE; round++) {
          for (let i = 0; i < 200; i++) items.push(new Item(i));
          for (let i = 0; i < 50; i++) items.shift();
          items.reverse();
          items.splice(10, 50, new Item(1));
          items.sort((a, b) => a.id - b.id);
          delete items[3];
          while (items.length > 20) items.pop();
          items.length = round % 3;
        }
      },
      () => {
        for (let i = 0; i < items.length; i++) checkItem(items[i]);
        for (const item of items) checkItem(item);
        for (const [, item] of items.entries()) checkItem(item);
        for (const key in items) checkItem(items[key]);
        const [first, , third, ...rest] = items;
        checkAll(first, third, items.at(-1), items[items.length - 1], rest[0]);
      },
      () => {
        items.forEach(checkItem);
        items
          .filter(item => item?.id !== 7)
          .map(item => item)
          .forEach(checkItem);
        checkItem(items.find(item => item?.id === 150));
        checkItem(items.reduce((_, item) => item, undefined));
        check(!items.includes(1) && items.indexOf("a") === -1, "found what never was there");
      },
      () => {
        checkAll(...items);
        checkAll(new Item(0), ...items);
        checkAll.apply(null, items);
        inTailPosition.forEach(call => call(checkAll));
        new Checked(...items);
        const copies = [items.slice(), [...items], items.concat(items), items.toReversed(), Array.from(items)];
        for (const copy of copies) copy.forEach(checkItem);
        [items].flat().forEach(checkItem);
        new Set(items).forEach(checkItem);
      },
    );
  },

  readWhileConverting() {
    const box = { list: [7] };
    const checkValue = value => check(value === undefined || value === 7 || value === 7.5 || value === "7", "read " + value);
    whileWriting(
      () => {
        for (let round = 0; round < 3_000 * SCALE; round++) {
          const list = [];
          for (let i = 0; i < 40; i++) list.push(7);
          box.list = list;
          for (const value of [7, 7.5, "7"]) for (let i = 0; i < 10; i++) list[i] = value;
          if (round % 4 === 0) Object.freeze(list);
          else if (round % 4 === 1) Object.seal(list);
        }
      },
      () => {
        const list = box.list;
        for (let i = 0; i < list.length; i++) checkValue(list[i]);
      },
      () => {
        for (const value of box.list) checkValue(value);
        checkValue(Math.max(...box.list));
        check(/^[7.5,]*$/.test(box.list.join()), "joined something else");
      },
      () => {
        new Float64Array(box.list).forEach(checkValue);
        new Int32Array(box.list).forEach(checkValue);
        box.list.toSorted((a, b) => a - b).forEach(checkValue);
      },
    );
  },

  readWhileBecomingExotic() {
    const box = { list: [1, , 1] };
    const getter = { get: () => [1].map(x => x)[0], set() {}, configurable: true };
    const prototype = Object.create(Array.prototype, { 1: getter });
    class Species extends Array {}
    const checkValue = value => check(value === undefined || value === 1, "read " + value);
    const read = () => {
      const list = box.list;
      for (const value of list) checkValue(value);
      list.slice().forEach(checkValue);
      check(list.indexOf(2) === -1, "found what never was there");
    };
    whileWriting(
      () => {
        for (let round = 0; round < 60 * SCALE; round++) {
          const list = (box.list = [1, , 1]);
          if (round % 3 === 0) Object.defineProperty(list, 0, getter);
          else if (round % 3 === 1) Object.setPrototypeOf(list, prototype);
          else list.constructor = Species;
        }
      },
      read,
      read,
    );
  },

  pushDoubles() {
    const count = 1_000_000 * SCALE;
    const list = [];
    onEachThread(id => {
      for (let i = id; i < count; i += THREADS) list.push(i + 0.5);
    });
    checkEachOnce(list.map(Math.floor), count);
  },

  // Each list is its maker's until the other thread converts it.
  storeDoublesWhileConverting() {
    const box = { list: [0.5] };
    whileWriting(
      () => {
        for (let round = 0; round < 3_000 * SCALE; round++) {
          const list = [0.5, 0.5];
          list.push(0.5);
          box.list = list;
          for (let i = 0; i < 100; i++) {
            list.push(i + 0.25);
            list[1] = i + 0.75;
            check(list[1] === i + 0.75 && list.at(-1) === i + 0.25, "lost a number");
          }
        }
      },
      () => (box.list[0] = "text"),
    );
  },

  callbacksWhileChanging() {
    const box = { list: [7] };
    const isValid = value => value === 7 || value === 7.5 || value === "7";
    // Like any other read, that of an element which has just been there may find none.
    const checkValue = value => (check(value === undefined || isValid(value), "read " + value), true);
    const read = () => {
      const list = box.list;
      list.forEach(checkValue);
      check(list.every(checkValue) && !list.some(value => !checkValue(value)), "a wrong answer");
      for (const value of list.map(value => value)) checkValue(value);
      for (const value of list.filter(value => value)) checkValue(value);
      for (const value of list.flatMap(value => value)) checkValue(value);
      for (const value of [list, list].flat()) checkValue(value);
      for (const value of list.slice(1)) checkValue(value);
      checkValue(list.findLast(value => !checkValue(value)));
      checkValue(list.reduceRight((_, value) => checkValue(value) && value, 7));
      const [first, second] = list;
      checkValue(first) && checkValue(second) && checkValue(list.at(-1));
    };
    const change = () => {
      for (let round = 0; round < 1_500 * SCALE; round++) {
        const list = (box.list = []);
        for (const value of [7, 7.5, "7"]) {
          for (let i = 0; i < 70; i++) list.push(value);
          list.sort((a, b) => a - b).splice(3, 5);
          if (round % 4 === 0) list.shift();
          list.length = 5;
        }
      }
    };
    for (const threads of [2, 4, 8]) whileWriting(change, ...Array.from({ length: threads - 1 }, () => read));
  },

  // The lists are short enough for the stubs.
  loopsOverTextAndList() {
    function countPairs(counts, one, other) {
      for (let i = 1; i <= one.length; i++) counts[one.charCodeAt(i - 1) & 1] += other.charCodeAt(i - 1) & 3;
    }
    const lists = Array.from({ length: THREADS }, () => [0, 0]);
    const rounds = 300;
    // Ropes, substrings and flat strings, which the first thread that comes resolves.
    const text = (unit, i) => [() => unit.repeat(40) + unit.repeat(60), () => unit.repeat(200).slice(2, 202), () => unit.repeat(100)][i % 3]();
    const texts = Array.from({ length: rounds }, (_, i) => [text("ab", i), text(i & 4 ? "ac" : "\u4e01c", i >> 1)]);
    onEachThread(id => texts.forEach(([one, other]) => countPairs(lists[id], one, other)));
    for (const counts of lists) check(counts.join() === `${rounds * 300},${rounds * 100}`, `counted ${counts}`);
  },

  sortWhileChanging() {
    // In order already, so that copying is much of the work.
    const fresh = () => Array.from({ length: 1000 }, (_, i) => i + 0.5);
    const isSound = value => value === undefined || value === "7" || (value < 1000 && value - Math.floor(value) === 0.5);
    const box = { list: fresh() };
    const byDifference = () => box.list.sort((a, b) => a - b);
    whileWriting(
      () => {
        let last = box.list;
        for (let round = 0; round < 6000 * SCALE; round++) {
          const next = fresh();
          check(last.every(isSound), "sorted in place");
          last = box.list;
          box.list = next;
          if (round % 8 === 0) last.length = 900;
          // Its elements are boxed in place.
          last[7] = "7";
        }
      },
      byDifference,
      byDifference,
      () => box.list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      () => check(box.list.toSorted((a, b) => a - b).every(isSound), "a sorted copy"),
    );
    for (const [list, sorted] of [
      [[3, 1, 2], "1,2,3"],
      [[3.5, 1, -2.5], "-2.5,1,3.5"],
      [[3, , 1, undefined, 2], "1,2,3,,"],
      [[3, "2", 1], "1,2,3"],
    ]) {
      box.list = list;
      together(() => box.list.sort((a, b) => a - b));
      check(list.join() === sorted, `sorted to ${list}`);
    }
  },

  moveElements() {
    const count = 4_000 * SCALE;
    for (let round = 0; round < 10; round++) {
      const list = [];
      const taken = onEachThread(id => {
        const mine = [];
        for (let i = id; i < count; i += THREADS) {
          const value = round % 2 ? i : new Item(i);
          if (i % 3) list.unshift(value);
          else list.splice(1, 0, value);
          list.reverse();
          const other = i % 5 < 2 ? list.shift() : list.splice(0, 1)[0];
          mine.push(round % 2 ? other : other.id);
        }
        return mine;
      });
      checkEachOnce(taken.flat(), count);
    }
  },

  searchWhileMoving() {
    const kept = new Item(0);
    const newList = () => [kept, "kept", 1, 2, 3, 4, 5, 6];
    const box = { list: newList() };
    whileWriting(
      () => {
        for (let round = 0; round < 2_000 * SCALE; round++) {
          const list = (box.list = newList());
          for (let i = 0; i < 20; i++) {
            check(list.includes(kept) && list.indexOf("kept") >= 0, "missed what is always there");
            check(list.concat(list).filter(value => value === kept).length === 2, "copied half a change");
          }
        }
      },
      () => box.list.reverse(),
    );
  },

  // The loop holds the list by the tag of its thread, which the other thread or the collector takes off.
  loopOverOwnList() {
    const size = 3_000;
    for (let round = 0; round < 40 * SCALE; round++) {
      const box = { list: undefined, isMoved: false };
      together(
        () => {
          const list = [];
          for (let i = 0; i < size; i++) list.push(0.5);
          Atomics.store(box, "list", list);
          let turns = stepAround(list, size, 1e9, box);
          for (let i = 0; i < size; i++) turns -= list[i] - 0.5;
          check(turns === 0, "lost a store");
        },
        () => {
          let list;
          while (!(list = Atomics.load(box, "list")) || list[0] < 3);
          if (round % 4 === 3) for (let i = 0; i < 1_000; i++) garbage = new Array(10_000).fill(i);
          for (let i = 0; i < 2 * size; i++) list.push(1.5);
          box.isMoved = true;
        },
      );
    }
  },

  // So many loops run between two changes that they hold the list without a fence.
  shortLoopsWhileGrowing() {
    const size = 64;
    for (let round = 0; round < 15 * SCALE; round++) {
      const list = Array.from({ length: size }, () => 0.5);
      const box = { list, isMoved: false };
      let passes = 0;
      whileWriting(
        () => {
          while (list[0] < 20_000);
          for (let i = 0; i < 4 * size; i++) list.push(1.5);
        },
        () => {
          for (let i = 0; i < 100; i++, passes++) stepAround(list, size, size, box);
        },
      );
      for (let i = 0; i < size; i++) check(list[i] === passes + 0.5, "lost a store");
    }
  },

  collections() {
    const each = 2_000 * SCALE;
    const map = new Map();
    const set = new Set();
    const weakMap = new WeakMap();
    const weakSet = new WeakSet();
    onEachThread(id => {
      for (let i = id * each; i < (id + 1) * each; i++) {
        const item = new Item(i);
        const key = i % 3 === 0 ? i : i % 3 === 1 ? item.text : item;
        check(!map.has(key) && !set.has(i) && !weakMap.has(item) && !weakSet.has(item), "there too early");
        map.set(key, 0.5).set(key, item).set(~i, 0);
        set.add(i).add(~i);
        weakMap.set(item, i);
        weakSet.add(item);
        check(map.get(key) === item && set.has(i) && weakMap.get(item) === i && weakSet.has(item), "lost an entry");
        check(map.delete(~i) && set.delete(~i) && map.size > i - id * each, "lost an entry");
      }
    });
    checkEachOnce([...set], THREADS * each);
    checkEachOnce(
      Array.from(map.values(), item => weakMap.get(item)),
      THREADS * each,
    );
  },

  walkWhileRehashing() {
    const lasting = 50;
    const map = new Map();
    const set = new Set();
    const cleared = new Map();
    // Each time entries in front of them go, the lasting ones move.
    const doomed = 100 * SCALE;
    for (let i = 0; i < doomed; i++) (map.set(~i, -1), set.add(~i));
    for (let i = 0; i < lasting; i++) (map.set(i, i), set.add(i));
    const checkWalk = values =>
      checkEachOnce(
        values.filter(value => value >= 0),
        lasting,
      );
    whileWriting(
      () => {
        for (let round = 0; round < doomed; round++) {
          map.delete(~round);
          set.delete(~round);
          for (let i = 0; i < 100; i++) (map.set(-0.5 - i, -1), set.add(-0.5 - i), cleared.set(i, new Item(i)));
          for (let i = 0; i < 100; i++) (map.delete(-0.5 - i), set.delete(-0.5 - i));
          cleared.clear();
        }
      },
      () => {
        const [keys, pairs, members] = [[], [], []];
        for (const [key] of map) keys.push(key);
        for (const pair of map) pairs.push(pair);
        for (const member of set) members.push(member);
        [keys, pairs.map(pair => pair[1]), members].forEach(checkWalk);
      },
      () => {
        const [values, members, stepped] = [[], [], []];
        map.forEach(value => values.push(value));
        set.forEach(member => members.push(member));
        for (let iterator = map.keys(), step; !(step = iterator.next()).done; ) stepped.push(step.value);
        [values, members, stepped].forEach(checkWalk);
      },
      () => {
        [[...set], [...map.values()], [...new Map(map).keys()], Array.from(new Set(set))].forEach(checkWalk);
        for (const item of cleared.values()) checkItem(item);
        checkItem(cleared.get(3));
      },
    );
  },

  sharedIterators() {
    const count = 5_000 * SCALE;
    const list = Array.from({ length: count }, (_, i) => i);
    for (const iterator of [list.values(), new Set(list).values(), new Map(list.entries()).keys()]) {
      const taken = onEachThread(id => {
        const mine = [];
        if (id % 2) for (const value of iterator) mine.push(value);
        else for (let step; !(step = iterator.next()).done; ) mine.push(step.value);
        return mine;
      });
      checkEachOnce(taken.flat(), count);
    }
  },

  readOnly() {
    const names = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q"]);
    const squares = new Map();
    const empty = new Map();
    const numbers = [];
    for (let i = 0; i < 100; i++) (squares.set(i, i * i), numbers.push(i));
    squares.delete(0);
    onEachThread(() => {
      for (let round = 0; round < 200 * SCALE; round++) {
        let sum = 0;
        for (const [key, square] of squares) sum += square - squares.get(key) + numbers[key];
        check(sum === 4950 && numbers.slice(1).concat(numbers).length === 199, "numbers");
        check(numbers.join("").length === 190 && numbers.lastIndexOf(3) === 3, "numbers");
        check(names.has("xqx".slice(1, 2)) && [...names].length === 17 && empty.keys().next().done, "names");
      }
    });
  },

  views() {
    const box = { view: new Int32Array(0) };
    const use = () => {
      const view = box.view;
      for (let i = 0; i < view.length; i++) {
        const value = view[i];
        check(value === undefined || value === 0 || value === i, "read " + value);
        view[i] = i;
      }
    };
    whileWriting(
      () => {
        for (let round = 0; round < 40 * SCALE; round++) {
          const buffer = new ArrayBuffer(1 << 20, round % 2 ? { maxByteLength: 1 << 21 } : undefined);
          box.view = new Int32Array(buffer);
          use();
          if (round % 2) buffer.resize(64);
          else new Int32Array(buffer.transfer(64)).fill(-1);
        }
      },
      use,
      use,
    );
  },

  callbacksOfViewsWhileResizing() {
    const buffer = new ArrayBuffer(8000, { maxByteLength: 8000 });
    const zero = value => (check(String(value) === "0", "was given " + value), value);
    const resize = () => {
      for (let round = 0; round < 60 * SCALE; round++) {
        for (const end = performance.now() + 0.1; performance.now() < end; );
        buffer.resize(round % 2 ? 8000 : 80 * (round % 5));
      }
    };
    // The compiled forms of sort() and filter() are for a view that is known to have no names of its own.
    whileWriting(resize, () => BigInt64Array.from(new BigInt64Array(buffer), x => zero(x * 2n)));
    whileWriting(resize, () => Float64Array.from(new Float64Array(buffer), x => zero(x)));
    whileWriting(resize, () => void new BigInt64Array(buffer).sort((a, b) => Number(zero(a - b))));
    whileWriting(resize, () => void new Float64Array(buffer).toSorted((a, b) => zero(a - b)));
    whileWriting(resize, () => new BigInt64Array(buffer).filter(x => x !== 1n).forEach(zero));
  },

  restrict() {
    const list = [1, 2, 3];
    const sizeOf = either => (either instanceof Map ? either.size : either.length);
    const both = [list, new Map([[1, 2]])];
    both.forEach(either => Thread.restrict(either));
    list[1] = 5;
    list.push(4);
    check([...list].join() === "1,5,3,4" && both.map(sizeOf).join() === "4,1", "the owner lost access");
    const uses = [() => list[0], () => (list[0] = 0), () => (list.length = 0), () => list.push(0), () => [...list]];
    together(() => {
      for (const use of [...uses, () => Array.prototype.push.call(list, 0), () => both[1].get(1), () => sizeOf(both[1])]) {
        let error;
        try {
          use();
        } catch (thrown) {
          error = thrown;
        }
        check(error instanceof ConcurrentAccessError, `use ${uses.indexOf(use)} did not throw`);
      }
    });
  },
};

for (const name of process.argv.slice(2)) {
  cases[name]();
  console.log(name);
}
