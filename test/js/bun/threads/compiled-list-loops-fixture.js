// Loops and methods over lists that threads share, in the forms that compiled code has for them.
// Arguments: the cases. "answers" prints what it computes, and each other case prints its name if it has passed.
const word = new Int32Array(new SharedArrayBuffer(1024));
const anything = JSON.parse("{}");

// The compiler knows nothing of what comes out, and takes what goes in to be shared.
function opaque(value) {
  const box = JSON.parse("{}");
  box[process.argv.length] = anything.last = value;
  return box[process.argv.length];
}
function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
// A copy has the tag of the thread that makes it, and no room to spare.
function integers(length, first = 0, step = 0) {
  return JSON.parse(JSON.stringify(Array.from({ length }, (_, i) => first + i * step))).slice();
}
function doubles(length, first = 0, step = 0) {
  const list = integers(length, first, step);
  list[0] = 0.5;
  list[0] = first;
  return list.slice();
}
function holderOf(data) {
  const holder = JSON.parse('{"data":null}');
  holder.data = data;
  return holder;
}

// In each round one thread makes something and uses it until the main thread has disturbed it once.
function race({ make, use, disturb, check }, milliseconds = 400) {
  const box = { made: null };
  word.fill(0);
  const user = new Thread(() => {
    try {
      for (let round = 1, end = performance.now() + milliseconds; round < 4 || performance.now() < end; round++) {
        const made = (box.made = make(round));
        Atomics.store(word, 0, round);
        let uses = 0;
        do use(made, uses++);
        while (Atomics.load(word, 32) !== round && !Atomics.load(word, 64));
        check?.(made, uses);
      }
    } finally {
      Atomics.store(word, 64, 1);
    }
  });
  try {
    for (let round = 1; !Atomics.load(word, 64);) {
      if (Atomics.load(word, 0) !== round) continue;
      for (let i = (round * 37) % 500; i > 0; i--) Atomics.load(word, 96);
      disturb(box.made, round);
      Atomics.store(word, 32, round++);
    }
  } finally {
    Atomics.store(word, 64, 1);
    user.join();
  }
}
// Leaves the elements that it finds as they are.
function reshape(list, round) {
  const length = list.length;
  if (round % 3) list.push(round % 3 === 1 ? 0.5 : "text");
  if (round % 2) list.length = length * 2 + 8;
  list.length = length;
}

const identity = opaque(value => value);
const loops = {
  storeEach(list, value) {
    for (let i = 0; i < 6; i++) list[i] = identity(value);
  },
  storeIntegers(list, value) {
    for (let i = -1; i < 9; i += 2) list[i] = identity(value) | 0;
  },
  storeFarAway(list, value) {
    for (let i = -2; i < 3; i++) list[(i >>> 0) + (i & 1) * 2 ** 32] = identity(value);
    return Object.keys(list).map(key => key + ":" + list[key]);
  },
  pushEach(list, value) {
    if (Array.isArray(list)) for (let i = 0; i < 6; i++) list.push(i & 1 ? identity(value) : i);
  },
  readEach(list) {
    const found = [];
    if (Array.isArray(list)) for (let i = 0; i < list.length; i++) found.push(identity(list[i]));
    for (const element of list) found.push(identity(element));
    for (const key of opaque([-1, 0, 1, 2, 3, 999])) found.push(list[key]);
    return found;
  },
  readWhileChanging(list, value) {
    const found = [];
    for (const element of list) {
      if (found.push(element) === 1) list[2] = value;
      else list.shift();
    }
    return found;
  },
  callBack(list, value) {
    if (!Array.isArray(list)) return;
    return [
      list.findIndex((element, i) => i > 0 && element === undefined),
      list.some(element => element === undefined),
      list.filter(element => element !== value),
      list.map(() => value),
      list.map(identity),
      list.reduce((count, _) => count + 1, 0),
    ];
  },
  unshiftOne: (list, value) => list.unshift(value),
  unshiftSeveral: (list, value) => list.unshift(value, 1) + list.unshift(1, 2, 3, value),
  sortAsTexts: list => list.sort(),
  sortAsNumbers: list => Array.isArray(list) && [...list].every(Number.isFinite) && list.sort((a, b) => b - a),
};

function addDigits(from, to, count) {
  for (let i = 0; i < count; i++) to.data[i] = (from.data[i] + to.data[i]) & 0xfffffff;
}
function addHalves(to, count) {
  for (let i = 0; i < count; i++) to.data[i] = to.data[i] * 1 + 0.5 + 0.5;
}
function addStep(list, step, count) {
  for (let i = 0; i < count; i++) list[i] += step.data;
}
function waitForDigit(table, holder) {
  let sum = 0;
  for (let i = 0; sum < 1; i = (i + 1) & 7) sum = table.data[i] * holder.data[i];
}
function multiplyInto(result, left, right) {
  for (let i = 0; i < left.length; i++) {
    for (let j = 0; j < right.length; j++) {
      const product = left[i] * right[j] + result[i + j];
      const carry = Math.floor(product / 1e7);
      result[i + j] = product - carry * 1e7;
      result[i + j + 1] += carry;
    }
  }
}
function scaleInto(result, factors, i) {
  for (let k = 0; k < result.length; k++) result[k] = result[k] + factors[i] * 2;
}
function waitForFactor(result, factors, i) {
  for (let k = 0; k < 2 ** 40; k++) if ((result[k & 7] = factors[i] * 0.5) > 0) break;
}
function countAt(list, count, distance) {
  for (let i = 0; i < count; i++) {
    list[i] = list[i] * 1 + 0.5;
    list[i + distance] += 0.5;
  }
}
function pushScaled(list) {
  const result = [];
  for (let i = 0; i < list.length; i++) result.push(list[i] * 2.5);
  return result;
}
function storeFlipped(list) {
  const result = [];
  for (let i = 0; i < list.length; i++) result[i] = list[i] ^ 5;
  return result;
}
function packCharacters(text) {
  const words = [];
  for (let i = 0; i < text.length; i++) words[i >>> 2] |= text.charCodeAt(i) << (24 - (i % 4) * 8);
  return words;
}
function pushOntoPublished(list, box) {
  const result = [];
  box.list = result;
  for (let i = 0; i < list.length; i++) result.push(list[i] | 0);
  return result;
}
function storeIntoPublished(list, box) {
  const result = [];
  box.list = result;
  for (let i = 0; i < list.length; i++) result[i] |= list[i];
  return result;
}
function addToPublished(list, box) {
  const result = [0, 0];
  box.list = result;
  for (let i = 0; i < list.length; i++) result[i & 1] = (result[i & 1] + list[i]) | 0;
  return result;
}
const overSeveralLists = {
  fillLiterals: (a, b) => [pushScaled(a), storeFlipped(a), packCharacters(show(b))],
  addDigits: (a, b) => addDigits(holderOf(a), holderOf(b), 4),
  multiplyInto: (a, b) => multiplyInto(a, b.slice(0, 2), b.slice(0, 2)),
  scaleInto: (a, b) => scaleInto(a, b, 1),
  countAt: (a, b) => countAt(a, 3, b.length & 1),
};

const shifted = list => (list.shift(), list);
const withHole = list => (delete list[1], list);
const lists = {
  empty: () => [],
  holes: () => new Array(4),
  literal: () => [3, 1, 2, 5],
  integers: () => integers(5, 9, -2),
  doubles: () => doubles(5, 1.5, 1),
  whole: () => doubles(4, 9999999, -1),
  zeros: () => [0, -0, 1.5, 0].slice(),
  texts: () => ["d", "b", "α", "a"],
  ropes: () => ["d", "b", "c", "a"].map(text => text.repeat(40) + identity(text)),
  values: () => [1, undefined, "a", undefined].slice(),
  integersWithHole: () => withHole(integers(4, 1, 1)),
  doublesWithHole: () => withHole(doubles(4, 1.5, 1)),
  shifted: () => shifted(integers(200, 1, 1)),
  shiftedWithHole: () => withHole(shifted(integers(200, 1, 1))),
  inheriting: () => Object.setPrototypeOf(withHole(integers(4, 1, 1)), [7, 8]),
  frozen: () => Object.freeze(integers(4, 1, 1)),
  frozenTexts: () => Object.freeze(["b", "a"]),
  withGetter: () => Object.defineProperty(integers(4, 1, 1), 2, { get: () => 6, set() {} }),
};
function show(value) {
  if (!Array.isArray(value)) return Object.is(value, -0) ? "-0" : String(value).slice(0, 20);
  const parts = [];
  for (let i = 0; i < Math.min(value.length, 20); i++) parts.push(Object.hasOwn(value, i) ? show(value[i]) : "hole");
  return `${value.length}[${parts}]`;
}
function answer(loop, a, b) {
  try {
    return show([loop(opaque(a), opaque(b)), a, b]);
  } catch (error) {
    return show([error.name, a, b]);
  }
}

// Each gives the sum of a list of the numbers from 0 to 99.
const add = (a, b) => a + b;
const total = opaque(list => {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i];
  return sum;
});
const throughCall = name => list => {
  let sum = 0;
  Array.prototype[name].call(list, x => ((sum += x), name === "every"));
  return sum;
};
const sums = {
  flatMap: list => total(list.flatMap(x => [x])),
  flatMapOfInner: list => total([0].flatMap(() => list)),
  flat: list => total(list.flat()),
  flatOfInner: list => total([list].flat()),
  map: list => total(list.map(x => x)),
  filter: list => total(list.filter(x => x !== -1)),
  chain: list =>
    list
      .filter(x => x !== -1)
      .map(x => x * 2)
      .reduce(add, 0) / 2,
  reduce: list => list.reduce((a, b) => a + b, 0),
  reduceFromFirst: list => list.reduce(opaque(add)),
  reduceRight: list => list.reduceRight((a, b) => a + b, 0),
  reduceRightFromLast: list => list.reduceRight(opaque(add)),
  forEach: (list, sum = 0) => (list.forEach(x => (sum += x)), sum),
  some: (list, sum = 0) => (list.some(x => (sum += x) < 0), sum),
  every: (list, sum = 0) => (list.every(x => (sum += x) >= 0), sum),
  find: (list, sum = 0) => (list.find(x => (sum += x) < 0), sum),
  findIndex: (list, sum = 0) => (list.findIndex(x => (sum += x) < 0), sum),
  findLast: (list, sum = 0) => (list.findLast(x => (sum += x) < 0), sum),
  findLastIndex: (list, sum = 0) => (list.findLastIndex(x => (sum += x) < 0), sum),
  indexOf: list => list.indexOf(99) * 50 + list.indexOf(undefined) + 1,
  lastIndexOf: list => list.lastIndexOf(1) * 4950 + list.lastIndexOf(undefined) + 1,
  includes: list => list.includes(99) * 4950 + list.includes(undefined),
  at: list => list.at(-1) * list.at(50),
  slice: list => total(list.slice()),
  concat: list => total(list.concat(list)) / 2,
  join: list => total(list.join().split(",").map(parseFloat)),
  with: list => total(list.with(0, 0)),
  toReversed: list => total(list.toReversed()),
  toSpliced: list => total(list.toSpliced(0, 1)),
  toSorted: list => total(list.toSorted((a, b) => b - a)),
  toSortedAsTexts: list => total(list.toSorted()),
  sortByDifference: list => (Array.isArray(list) ? total(list.sort((a, b) => a - b)) : 0),
  sortByComparator: list => total(list.sort((a, b) => (a < b ? -1 : 1))),
  sortAsTexts: list => total(list.sort()),
  reverse: list => total(list.reverse()),
  from: list => total(Array.from(list)),
  fromMapped: list => total(Array.from(list, x => x)),
  spread: list => total([...list]),
  apply: list => Math.max.apply(null, list) * 50,
  destructure: ([first, second, ...rest]) => first + second + total(rest),
  groupBy: list => total(Object.groupBy(list, () => "all").all),
  set: list => total([...new Set(list)]),
  indexed: total,
  indexedWithCall(list, sum = 0) {
    for (let i = 0; i < list.length; i++) sum += identity(list[i]);
    return sum;
  },
  backwards(list, sum = 0) {
    for (let i = list.length; i--;) sum += list[i];
    return sum;
  },
  forOf(list, sum = 0) {
    for (const x of list) sum += x;
    return sum;
  },
  forOfEntries(list, sum = 0) {
    for (const [, x] of list.entries()) sum += x;
    return sum;
  },
  forIn(list, sum = 0) {
    for (const key in list) sum += list[key];
    return sum;
  },
  pushScaled: list => total(pushScaled(list)) / 2.5,
};
for (const name of "forEach map filter flatMap some every find findIndex findLast findLastIndex".split(" "))
  sums[name + "ThroughCall"] = throughCall(name);

// The lookups of a pause take longer in a holder whose properties come and go.
function raceWithUnrolledLoops(change) {
  const length = 17_000;
  const zeros = doubles(length + 1);
  const slowHolderOf = data => {
    const holder = holderOf(data);
    for (let i = 0; i < 3; i++) holder["key" + i] = i;
    delete holder[opaque("key0")];
    return holder;
  };
  const one = slowHolderOf(1);
  for (const use of [to => addHalves(to, length), to => addStep(to.data, one, length)]) {
    race({
      make: round => (round & 1 ? holderOf : slowHolderOf)(zeros.slice()),
      use,
      disturb(to, round) {
        for (let i = (round * 7919) % 8000; i > 0; i--) Atomics.load(word, 96);
        change(to.data);
      },
      check(to, uses) {
        for (let i = 0; i < length; i += 100) same(to.data[i], uses);
      },
    });
  }
}

const cases = {
  answers() {
    for (const [kind, make] of Object.entries(lists)) {
      for (const [name, loop] of Object.entries(loops)) {
        for (const value of [4, -0, 2.5, NaN, "text", undefined, true])
          console.log(name, kind, answer(loop, make(), value));
        console.log(name, kind, new Thread(answer, loop, make(), 4).join());
      }
      for (const [name, loop] of Object.entries(overSeveralLists)) {
        for (const makeOther of Object.values(lists)) console.log(name, kind, answer(loop, make(), makeOther()));
        const list = make();
        console.log(name, kind, answer(loop, list, list));
      }
    }
  },
  storesToDoublesAreKept() {
    race({
      make: round => doubles(round & 8 ? 48 : 3000),
      use(list, uses) {
        for (let i = 0; i < 48; i++) same(list[i], uses);
        // A read would wait for the other thread.
        for (let i = 0; i < 48 * 16; i++) list[i >> 4] = identity(uses + 1);
      },
      disturb: reshape,
    });
  },
  pushesAreKept() {
    const pushInLine = list => {
      if (Array.isArray(list)) for (let i = 0; i < 16; i++) list.push(identity(1));
    };
    const pushByStub = list => {
      for (let i = 0; i < 16; i++) identity(Array.prototype.push).call(list, 1);
    };
    for (const push of [pushInLine, pushByStub]) {
      race({
        make: round => (round & 1 ? doubles : integers)(1, 1),
        use: push,
        disturb(list) {
          for (let i = 0; i < 16; i++) push(list);
        },
        check: (list, uses) => same(list.length, 1 + (uses + 16) * 16),
      });
    }
  },
  readBehindLengthFindsOnlyElements() {
    race({
      make: () => integers(200, 7),
      use(list) {
        for (const element of list)
          if (element !== 7 && element !== 0.5 && element !== "text") same(identity(element), undefined);
      },
      disturb(list, round) {
        if (round % 4 === 1) for (let i = 0; i < 150; i++) list.shift();
        else if (round % 4 === 2) list.length = 3;
        reshape(list, round);
      },
    });
  },
  // An insertion leaves holes while it has the lock, and a shift moves the lengths to where an element was.
  readOfOwnerFindsOnlyElements() {
    const read = opaque((list, key) => list[key]);
    const changes = [
      list => (list.shift(), list.unshift(7, 7), list.shift()),
      list => list.push(list.shift()),
      list => (list.splice(0, 0, 7, 7), list.splice(2, 2)),
      list => (list.unshift(7, 7, 7, 7, 7), (list.length -= 5)),
    ];
    race({
      make: round => (round & 4 ? integers(round & 8 ? 100 : 4, 7) : shifted(integers(200, 7))),
      use(list) {
        for (let i = 0; i < 64; i++) same(read(list, i & 1), 7);
      },
      disturb(list, round) {
        for (let i = 0; i < 500; i++) {
          changes[round & 3](list);
          // Or the reader would spend its time waiting for the lock.
          for (let j = (i % 100) * 8; j > 0; j--) Atomics.load(word, 96);
        }
      },
    });
  },
  callbacksGetOnlyElements() {
    race({
      make: () => integers(100, 7),
      use(list) {
        if (!Array.isArray(list)) return;
        const isElement = element => element === 7 || element === 0.5 || element === "text" || element === undefined;
        for (const element of list.filter(element => element !== 0.5)) same(isElement(element), true);
        for (const element of list.map(element => [element])) same(isElement(element?.[0]), true);
        same(
          list.findIndex(element => typeof element === "object"),
          -1,
        );
      },
      disturb(list, round) {
        if (round & 4) list.length = round % 7;
        for (let i = 0; i < 300; i++) list.push(7);
        reshape(list, round);
      },
    });
  },
  loopOverPropertiesLosesNoStore() {
    for (const length of [40, 10_000]) {
      const zeros = integers(length);
      const ones = holderOf(integers(length, 1));
      race({
        make: () => holderOf(zeros.slice()),
        use: to => addDigits(ones, to, length),
        disturb: (to, round) => reshape(to.data, round),
        check: (to, uses) => to.data.forEach(digit => same(digit, uses)),
      });
    }
  },
  unrolledLoopOverPropertiesSeesGrowth() {
    raceWithUnrolledLoops(list => (list.length *= 2));
  },
  unrolledLoopOverPropertiesSeesOtherKind() {
    raceWithUnrolledLoops(list => (list[list.length - 1] = "text"));
  },
  // A pause of the loop looks `data` up again, for which it may wait for a lock, even that of its own list.
  lookupInPauseWaitsForWriter() {
    const length = 10_000;
    const zeros = integers(length);
    const ones = holderOf(integers(length, 1));
    race({
      make(round) {
        const list = zeros.slice();
        // With a store that the compiler can follow, addDigits() would get no burst over lists.
        return round & 4 ? holderOf(list) : (opaque(list).data = opaque(list));
      },
      use: to => addDigits(ones, to, length),
      disturb(to, round) {
        for (let i = round % 5; i > 0; i--) to["key" + ((round * i) % 23)] = i;
        if (round % 7 === 0) delete to["key" + (round % 23)];
        reshape(to.data, round);
        if (round % 64 === 0) Bun.gc(false);
      },
      check: (to, uses) => to.data.forEach(digit => same(digit, uses)),
    });
  },
  loopSeesOtherProperty() {
    const table = holderOf(integers(64, 1));
    race({
      make: () => holderOf(integers(64)),
      use: holder => waitForDigit(table, holder),
      disturb(holder, round) {
        const data = integers(64, 1);
        if (round & 1) holder.data = data;
        else Object.defineProperty(holder, "data", { get: () => data });
      },
    });
  },
  loopSeesOtherFactor() {
    race({
      make: () => doubles(64),
      use: factors => waitForFactor(doubles(8), factors, 3),
      disturb: factors => (factors[3] = 1),
    });
  },
  copiesHoldOnlyElements() {
    race({
      make: round => (round & 8 ? doubles : integers)(round & 16 ? 5000 : 40, 2),
      use(list) {
        for (const element of opaque(pushScaled(list)))
          same(element === 5 || element === 1.25 || element !== element, true);
        for (const element of opaque(storeFlipped(list))) same(element === 7 || element === 5, true);
      },
      disturb(list, round) {
        const length = list.length;
        for (let i = 0; i < 20; i++) {
          list.length = round % 7;
          list.push(...integers(Math.min(length, 100), 2));
        }
        reshape(list, round);
      },
    });
  },
  publishedLiteralLosesNoStore() {
    const ones = integers(20_000, 1);
    for (const fill of [pushOntoPublished, storeIntoPublished, addToPublished]) {
      race({
        make: () => ({ list: [] }),
        use(box) {
          const list = fill(ones, box);
          same(list.length < 100 ? list[0] + list[1] : list.filter(element => element === 1).length, ones.length);
        },
        disturb(box, round) {
          for (let i = 0; i < 100_000 && !box.list.length; i++);
          box.list.push(round & 1 ? 0.5 : "text", "and", "more");
        },
      });
    }
  },
  // The hole sends a turn to the generic copy, behind its first store.
  storeIsNeverTakenBack() {
    const one = doubles(1, 1);
    race({
      make: () => doubles(2),
      use(list) {
        list.length = 1;
        list.length = 2;
        multiplyInto(list, one, one);
      },
      disturb(list) {
        for (let i = 0, last = 0; i < 2000; i++) {
          const seen = identity(list)[0];
          if (seen < last) same(seen, last);
          last = seen;
        }
      },
      check: (list, uses) => same(list[0], uses),
    });
  },
  sortOfTextsLosesNoElement() {
    race({
      make: () => integers(12, 10, 1).map(String),
      use: list => list.reverse().sort(),
      disturb(list) {
        for (let i = 1; i <= 4; i++) list.unshift(String(-i));
      },
      check: list => same(new Set(list).size, 16),
    });
  },
  // It is not atomic, and writes a sorted copy back.
  sortOfNumbersStoresOnlyElements() {
    race({
      make: round => (round & 1 ? doubles : integers)(300, 400, -1),
      use: list => Array.isArray(list) && list.sort((a, b) => a - b),
      disturb(list, round) {
        if (round & 4) list.length = round % 7;
        reshape(list, round);
      },
      check: list =>
        list.forEach(x => same(x === 0.5 || x === "text" || x === undefined || (x > 100 && x <= 400), true)),
    });
  },
  // These move the elements out of the vector, and change none.
  sealingHidesNoElement() {
    const changes = [
      Object.seal,
      Object.preventExtensions,
      list => Object.defineProperty(list, 0, { configurable: false }),
    ];
    const wrong = new Set();
    for (const [name, sumOf] of Object.entries(sums)) {
      race(
        {
          make(round) {
            const list = (round & 1 ? doubles : integers)(100, 0, 1);
            if (round & 2) (list.push("text"), list.pop());
            return list;
          },
          use: list => sumOf(list) === 4950 || wrong.add(name),
          disturb: (list, round) => changes[round % 3](list),
        },
        Number(process.env.MILLISECONDS ?? 15),
      );
    }
    same([...wrong].join(), "");
  },
  unshiftsLoseNoElement() {
    const unshiftAndPop = list => {
      list.unshift(1.5);
      list.unshift(1.5, 1.5);
      for (let i = 0; i < 3; i++) same(list.pop(), 1.5);
    };
    race({
      make: round => doubles(round & 1 ? 4 : 200, 1.5),
      use: unshiftAndPop,
      disturb(list) {
        for (let i = 0; i < 100; i++) unshiftAndPop(list);
      },
      check: list => same(list.length % 196, 4),
    });
  },
};

for (const name of process.argv.slice(2)) {
  if (process.env.ON_THREAD) new Thread(cases[name]).join();
  else cases[name]();
  console.log(name);
}
export {};
