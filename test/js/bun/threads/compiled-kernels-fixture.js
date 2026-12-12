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

// Each goes on until `control.stop` is set, or to its bound. The store to `progress` keeps it from being unrolled.
let progress = 0;
const counted = {
  up(list, control, from, to) {
    let sum = 0;
    for (let i = from | 0; i < (to | 0); i++) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + i) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
  upToByThree(list, control, from, to) {
    let sum = 0;
    for (let i = from; i <= to; i += 3) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + i) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
  down(list, control, from, to) {
    let sum = 0;
    for (let i = to | 0, first = from | 0; i > first; i--) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + i) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
  downToByTwo(list, control, from, to) {
    let sum = 0;
    for (let i = to | 0, first = from | 0; i >= first; i -= 2) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + i) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
  meeting(list, control, from, to) {
    let sum = 0;
    for (let i = from | 0, j = to | 0; i < j; i++, j--) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + j) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
  uneven(list, control, from, to) {
    let sum = 0;
    for (let i = from | 0, end = to | 0; i < end; i += 1 + (sum & 1)) {
      if (control.stop) return -1;
      if (list[i & 7] > 3) sum = (sum + i) | 0;
      else if (sum & 1) sum ^= i;
      progress = sum;
    }
    return sum;
  },
};

const point = () => ({ x: 2, y: 3 });
function points(length, repeats = 1) {
  const list = [];
  for (let i = 0; i < length; i++) list.push(i % repeats ? list[i - 1] : point());
  return list;
}
function removeX(object) {
  delete object.x;
}
function sumOfFields(list) {
  let sum = 0;
  for (const each of list) sum += each.x;
  return sum;
}
function sumOfProducts(list) {
  let sum = 0;
  for (const each of list) sum += each.y * each.x;
  return sum;
}
function sumOfSquares(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i].x * list[i].x;
  return sum;
}
function countOthers(list) {
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const x = list[i].x;
    if (typeof x !== "number" && x !== undefined) count++;
    count += list[i].y - 3;
  }
  return count;
}
function waitForRemoval(list, last) {
  for (let i = 0, sum = 0; sum === sum; i = (i + 1) & 1) sum = list[i].x * last.x;
}
const overPoints = list => [sumOfFields(list), sumOfProducts(list), sumOfSquares(list), countOthers(list)];

const arithmetic = {
  dot: (out, a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross(out, a, b) {
    const ax = a[0],
      ay = a[1],
      az = a[2],
      bx = b[0],
      by = b[1],
      bz = b[2];
    out[0] = ay * bz - az * by;
    out[1] = az * bx - ax * bz;
    out[2] = ax * by - ay * bx;
  },
  readBehindStores(out, a, b) {
    out[0] = a[1] * b[2] - a[0];
    out[1] = a[2] * b[0] - a[1];
    out[2] = a[0] * b[1] - out[0];
  },
  accumulate(out, a, b) {
    out[0] += a[0] * b[0];
    out[1] += a[1] * b[1];
    out[2] += a[2] * b[2];
  },
  copy(out, a, b) {
    out[0] = a[0];
    out[1] = a[1];
    out[2] = b[2];
    out[3] = b[3];
    out[4] = out[0];
    out[5] = a[4];
    out[6] = b[0];
    out[7] = b[1];
  },
};
const calls = [];
const vectors = {
  doubles: () => doubles(5, 1.5, 1),
  integers: () => integers(5, 3, -1),
  literal: () => [0.5, -0, 2],
  short: () => doubles(2, 1.5, 1),
  holes: () => new Array(4),
  withHole: () => [1.5, , 2.5, 3.5].slice(),
  withNaN: () => [1.5, NaN, Infinity].slice(),
  texts: () => ["1", 2, "3"],
  converted: () => [1.5, { valueOf: () => calls.push("valueOf") }, 2.5],
  bigInts: () => [1n, 2n, 3n],
  accessor: () =>
    Object.defineProperty(doubles(4, 1.5, 1), 1, { get: () => calls.push("get"), set: x => calls.push(x) }),
  inheriting: () => Object.setPrototypeOf([1.5, , 2.5].slice(), [7, 8, 9, 10]),
  frozen: () => Object.freeze(doubles(4, 1.5, 1)),
  view: () => Float32Array.of(1.5, 2.5, 3.5),
};
const show = value => (Object.is(value, -0) ? "-0" : typeof value + value);
function answer(name, ...operands) {
  let result;
  try {
    result = arithmetic[name](opaque(operands[0]), opaque(operands[1]), opaque(operands[2]));
  } catch (error) {
    result = error.name;
  }
  return [name, show(result), Array.from(operands[0], show), calls.splice(0)].join(" ");
}

const cases = {
  answers() {
    const list = integers(8, 0, 1);
    const control = { stop: false };
    for (const [name, loop] of Object.entries(counted)) {
      for (const turns of [-5, 0, 1, 2047, 2048, 2049, 4096, 6144, 6145, 13_000]) {
        const starts = [0, -3000, 2 ** 31 - 4 - turns, -(2 ** 31) + 8].filter(from => from < 2 ** 31);
        console.log(name, turns, starts.map(from => loop(list, control, from, from + turns)).join(), progress);
      }
    }
    for (const x of [2, undefined, null, 1.5, "x"]) {
      const changed = points(20);
      changed[11].x = x;
      console.log(overPoints(changed).join());
      removeX(changed[11]);
      console.log(overPoints(changed).join());
      changed[11].x = x;
      console.log(overPoints(changed).join());
    }
    // Only what a loop is seen to call is compiled for lists of numbers.
    for (let i = 0; i < process.argv.length; i++) {
      const [out, a] = [opaque(vectors.doubles()), opaque(vectors.doubles())];
      arithmetic.cross(out, a, a);
      arithmetic.readBehindStores(out, a, out);
      console.log(arithmetic.dot(out, out, a), arithmetic.copy(out, a, out), out.join());
    }
    for (const name of Object.keys(arithmetic)) {
      for (const one of Object.values(vectors)) {
        for (const other of Object.values(vectors)) {
          const both = one();
          console.log(
            answer(name, one(), other(), other()),
            answer(name, both, both, other()),
            answer(name, both, other(), both),
          );
        }
      }
    }
  },
  // Each would take seconds to get to its bound.
  countedLoopsPause() {
    for (const loop of Object.values(counted)) {
      for (const disturb of [() => {}, () => Bun.gc(true), list => reshape(list, 1)]) {
        const list = integers(8, 0, 1);
        const control = { stop: false };
        Atomics.store(word, 0, 0);
        const thread = new Thread(() => {
          for (let i = 0; i < 100; i++) loop(list, control, 0, 50);
          Atomics.store(word, 0, 1);
          return loop(list, control, -(2 ** 31) + 8, 2 ** 31 - 8);
        });
        while (!Atomics.load(word, 0));
        for (let i = 0; i < 100_000; i++) Atomics.load(word, 96);
        disturb(list);
        control.stop = true;
        same(thread.join(), -1);
      }
    }
  },
  loopsFindFieldOrUndefined() {
    let list = points(1);
    race({
      make: () => void (list = points(200, 100)),
      use() {
        const [fields, products, squares, others] = overPoints(list);
        same(fields || 400, 400);
        same(products || 1200, 1200);
        same(squares || 800, 800);
        same(others, 0);
      },
      disturb: () => (removeX(list[199]), removeX(list[0])),
    });
  },
  loopSeesRemoval() {
    let list = points(1);
    race(
      {
        make: () => void (list = points(3)),
        use: () => waitForRemoval(list, list[2]),
        disturb: (_, round) => removeX(list[round % 3]),
      },
      100,
    );
  },
  arithmeticFindsOnlyElements() {
    const changes = [reshape, list => (list[3] = "text"), Object.seal, list => list.push(list.shift())];
    race({
      make: round => doubles(round & 8 ? 2000 : 8, 2.5),
      use(list) {
        const out = doubles(3);
        for (let i = 0; i < 64; i++) arithmetic.accumulate(opaque(out), opaque(list), opaque(list));
        same(out[0] + out[1] + out[2], 1200);
      },
      disturb: (list, round) => changes[round & 3](list, round >> 2),
    });
  },
  arithmeticStoresOnce() {
    race({
      make: round => ({ out: doubles(round & 8 ? 3000 : 4), ones: doubles(4, 1) }),
      use({ out, ones }) {
        for (let i = 0; i < 16; i++) arithmetic.accumulate(opaque(out), opaque(ones), opaque(ones));
      },
      disturb({ out, ones }, round) {
        reshape(out, round);
        if (round & 4) ones[round % 3] = { valueOf: () => 1 };
      },
      check: ({ out }, uses) => same(out.slice(0, 3).join(), [16 * uses, 16 * uses, 16 * uses].join()),
    });
  },
};

for (const name of process.argv.slice(2)) {
  if (process.env.ON_THREAD) new Thread(cases[name]).join();
  else cases[name]();
  console.log(name);
}
export {};
