// Loops that keep their numbers without boxes, elements of all kinds, Math, switches and sorts. With an argument, each hunch fails.

const isAll = process.argv.length > 2;
const show = x =>
  Array.isArray(x) || ArrayBuffer.isView(x)
    ? `[${Array.from(x, show)}]`
    : Object.is(x, -0)
      ? "-0"
      : (typeof x)[0] + String(x);
function attempt(f, ...args) {
  try {
    return show(f(...args));
  } catch (error) {
    return error.name;
  }
}
let asked = 0;
const EDGES = [30, 31, 32, 39, 40, 52, 53, 62, 63, 64].flatMap(n => [2 ** n - 3, 2 ** n, 2 - 2 ** n]);
const ODD = [0, -0, 1, -1, 3, 0.5, -0.5, 2.5, 0.49999999999999994, 255.5, 5e-324, NaN, Infinity, -Infinity, ...EDGES];
ODD.push("2", "x", undefined, null, true, 5n, { valueOf: () => ++asked & 7 });

const scalars = {
  steps(a, b) {
    let bits = 0;
    for (let n = 0; n < 6; n++) ((bits ^= a & b), a++, (b -= 2));
    return [a, b, bits];
  },
  grows(a, b) {
    let bits = 0;
    for (let n = 0; n < 70 && typeof a !== "string"; n++) ((a = a + a + b), (bits = (bits << 1) ^ a));
    return [a, bits];
  },
  zeros(a, b) {
    let [product, sum, difference] = [1, 1, 1];
    for (let n = 0; n < 2; n++) {
      product = (a >> 20) * (b >> 20);
      sum = product + product;
      difference = product - (a & 1);
    }
    return [product, sum, difference, -(a & 1), product | 0];
  },
  rounded(a, b) {
    for (let n = 0; n < 4; n++)
      ((a = ((a >>> 0) * (b >>> 10) + n) | 0), (b = ((b & 0x3ffffff) * (a & 0xfffffff) + 1) >>> 0));
    return [a, b];
  },
  untouched(a, b) {
    for (let n = 0; n < 3; n++) if (n > b) a = (a + n) & 255;
    return a;
  },
  swaps(a, b) {
    for (let n = 0, c = 1; n < 5; n++) {
      const t = (c + n) ^ (c >>> 1);
      ((c = a), (a = b), (b = t));
      if (n === 0 && t > c) break;
    }
    return [a, b];
  },
  nested(a, b) {
    let sum = 0;
    outer: for (let n = 0; n < 4; n++, a++)
      for (let k = 0; k < 4; k++) {
        sum = sum + a + k;
        if ((sum & 7) === 3) continue outer;
        if ((sum & 15) === 4) break outer;
        b = b * 2 - k;
      }
    return [a, b, sum];
  },
  caught(a, b) {
    let sum = 1;
    try {
      for (let n = 0; n < 5; n++) ((sum = (sum * 3 + n) | 0), a++, (sum += n > 2 ? b & a : 1));
    } catch {
      return ["caught", sum, a];
    }
    return [sum, a];
  },
  paused(a, b) {
    function* run(a, b) {
      for (let n = 0; n < 9; n++) if (((a = (a + b + n) ^ (a >> 3) ^ (b << 2)), b++, (n & 3) === 3)) yield a;
      yield b;
    }
    return [...run(a, b)];
  },
  rests: (a, b) => [
    a % b,
    (a * 48271) % 2147483647,
    (a * 3) % b,
    (a >>> 0) % b,
    a % 1,
    a % 256,
    a % 4294967296,
    a % 4294967297,
  ],
  math(a, b) {
    const rounded = [
      Math.floor(a),
      Math.ceil(a),
      Math.round(a),
      Math.trunc(a),
      Math.fround(a),
      Math.round((a >> 9) * (b >> 9)),
    ];
    return [rounded, Math.abs(a), Math.sqrt(a), Math.min(a, b), Math.max(a, b), Math.imul(a, b), Math.clz32(a)];
  },
  squares: (a, b) => [a ** 2, (a | 0) ** 2, Math.pow(b, 2), Math.min(a, 0, b), Math.max(a, b, -0)],
  halves(a, b) {
    for (let n = -2; n < 2; n++) b = (b << 3) ^ (((a | 0) + n) / 8) ^ Math.floor(((a >> 1) - n) / 4) ^ (n / 2);
    return [b, Math.floor((a | 0) / 2)];
  },
  curves: (a, b) => [Math.sin(a), Math.cos(a), Math.exp(a), Math.log(a), Math.pow(a, b)],
  cases(a, b) {
    let path = 0;
    // prettier-ignore
    switch (a) {
      case 3: path += 1;
      case 0: path += 2; break;
      case -1: return "less";
      default: path += 4;
      case 1: path += 8; break;
      case 2: case 4: case 5: case 1073741824: case -2147483646: path += 16; break;
      case 3: return "again";
      case 2147483648: case 0.5: case "2": case b: return "late";
    }
    return path;
  },
};
scalars.shared = function (a, b) {
  let sum = 0;
  // prettier-ignore
  for (let n = 0; n < 3; n++, a++)
    switch (b > 4 ? [a] : b > 3 ? "" + a + b : a) {
      case 0: case 1: case 3: sum += a << 4; break;
      case 2: case 4: continue;
      case 5: default: sum ^= a;
    }
  return sum;
};
// Only the source has a way back, and the sum may have the bits of a boxed 0.
const AGAIN = false;
function once(a, b) {
  let n = (a >>> 0) + (b >>> 0),
    h = 0;
  do h = (n * 3 + b) & 255;
  while (AGAIN);
  return [n, h];
}
scalars.once = (a, b) => [once(a, b), once(-1, 1)];
function report(name, f, firsts, seconds) {
  for (const a of firsts) console.log(name, seconds.map(b => attempt(f, a, b)).join(" "), asked);
}
for (const [name, f] of Object.entries(scalars)) {
  for (let n = 0; n < 3000; n++) f(n % 7, 1 + (n % 5));
  if (isAll) report(name, f, ODD, ODD);
}

const START = [1, -2, 300, 2 ** 31, 0.5, 70000];
const nans = Kind => new Kind(new Uint8Array(6 * Kind.BYTES_PER_ELEMENT).fill(255).buffer);
const MAKERS = [
  () => new Float64Array(START),
  () => new Float32Array(START),
  () => new Int8Array(START),
  () => new Uint8ClampedArray(START),
  () => new Int16Array(START),
  () => new Uint16Array(START),
  () => new Int32Array(START),
  () => new Uint32Array(START),
  () => [...START],
  () => Buffer.from(START),
  () => nans(Float64Array),
  () => nans(Float32Array),
  () => new Float64Array(new Uint32Array([0x10000000, -1, 5, 0xfff7ffff]).buffer),
  () => new Float32Array(START).subarray(3, 5),
  () => [1, , "3", -0],
  () => Object.freeze([...START]),
  () => ({ length: 3, 2: 5, 1: 4, 0: 3 }),
  () => Object.freeze({ length: 3, 2: 5, 1: 4, 0: 3 }),
  () => "123",
  () => 7,
  () => null,
];
// The profile sees each of these with one kind.
// prettier-ignore
const elements = [
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++, at++) sum += list[at] * 2, list[at] = x; return sum; },
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++) sum -= list[at + n], list[at + n] = x / 3, sum -= list[at + n]; return sum; },
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++) list[at] = x + n, sum = (sum + list[at++]) | 0; return sum; },
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++) list[at + n] = x - n, sum ^= list[at]; return sum; },
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++) sum = list[at] * list[n], list[n] = x >> n; return sum; },
  (list, at, x) => { let sum = 0; for (let n = 0; n < 3; n++) sum += list[at * 2 + n] === x, list[at]++; return sum; },
  (list, at, x) => { for (let n = 0; n < 3; n++) list[n] += x, at = list[at] & 3; return at; },
  (list, at, x) => { let last = 0; for (let n = 0; n < 3; n++) last = list[at + n], list[n + 1] = (last + x) >>> 1; return last; },
  (list, at, x) => { let last = 0; for (let n = 0; n < 3; n++) last = list[at + n], list[n + 5] = x, x = x * 1; return last; },
];
elements.forEach((f, kind) => {
  for (let n = 0; n < 3000; n++) f(MAKERS[kind](), n & 1, 2 + (n & 63));
  if (!isAll) return;
  const run = (list, at, x) => [f(list, at, x), list[0], list[1], list[2], list[5], list.length];
  report("stores", (make, x) => run(make(), 0, x), MAKERS, ODD);
  report("indices", (make, at) => run(make(), at, 9), MAKERS, [
    -0,
    -1,
    0.5,
    4,
    6,
    2 ** 32,
    2 ** 32 + 1,
    NaN,
    "1",
    null,
  ]);
  const shrinks = list => ({
    valueOf: () => (list.buffer ? list.length && list.buffer.transfer() : (list.length = 1), 1),
  });
  for (const list of MAKERS.slice(0, 9).map(make => make())) console.log(attempt(run, list, 0, shrinks(list)));
});

for (const make of MAKERS.slice(0, 14)) {
  const [list, seen] = [make(), []];
  for (const x of list) (seen.push(x), (list[seen.length & 1] = 5));
  for (const key of list.keys()) seen.push(key, list[key + 5]);
  console.log(show(seen));
}

function overlapping(doubles, words, bytes) {
  let sum = 0;
  for (let n = 0; n < 4; n++) {
    doubles[n] = n + 0.5;
    words[2 * n + 1] ^= 1 << 20;
    bytes[8 * n + 6] += 1;
    sum += doubles[n] * (words[2 * n + 1] >> 16);
  }
  return sum;
}
const shared = new Float64Array(4);
for (let n = 0; n < 3000; n++)
  asked = overlapping(shared, new Int32Array(shared.buffer), new Uint8Array(shared.buffer));
console.log(asked);

const numbered = { name: 0 };
for (let n = 300; n--;) numbered[3 * n] = n;
function total() {
  let sum = 0;
  for (let n = 0; n < 900; n += 3) sum += numbered[n] = (numbered[n] ?? 1000) + 1;
  return sum;
}
console.log(total(), delete numbered[30], total());
Object.defineProperty(numbered, 60, { get: () => -5, set() {} });
console.log(total(), Object.defineProperty(numbered, 90, { writable: false })[90], attempt(total), numbered[90]);

const COMPARATORS = [(a, b) => a - b, (a, b) => b - a, (a, b) => a - a, (a, b = 0) => b - a, (a, b) => a - asked];
COMPARATORS.push(function (a, b) {
  return b - a;
});
COMPARATORS.push(Math.max, Math.atan2, COMPARATORS[0].bind(null, 3), async (a, b) => a - b);
for (const length of [3, 40, 700])
  for (const compare of COMPARATORS.slice(0, 2)) {
    const run = Array.from({ length }, (_, n) => (n >> 1) - 7.5);
    for (const first of [run, run.toReversed()])
      for (const rest of [[], [3], [-Infinity, 1e9, 0], run]) console.log(first.concat(rest).sort(compare).join());
  }
for (const length of [2, 9, 255, 256, 3000])
  for (const odd of isAll ? [1, -0, NaN, -Infinity, Infinity, -5e-324, "3", undefined, "hole", "frozen"] : [1])
    for (const compare of COMPARATORS) {
      const list = Array.from({ length }, (_, n) => (n % 4 || odd?.length > 1 ? (((n * 7919) % 101) - 50) / 2 : odd));
      odd === "hole" ? delete list[0] : odd === "frozen" && Object.freeze(list);
      let hash = 0;
      for (const c of attempt(() => list.sort(compare))) hash = (hash * 31 + c.charCodeAt(0)) | 0;
      console.log(length, hash);
    }

for (const text of [
  "",
  "ab\xff",
  "a\u3042\ud83d\ude00\ud83db\ude00\ud83d",
  "x".repeat(40 + isAll) + process.argv.length,
]) {
  const [seen, steps] = [[], text[Symbol.iterator]()];
  for (const c of text) seen.push(escape(c));
  for (const c of steps) seen.push(escape(c), escape(steps.next().value));
  console.log(seen.join(), steps.next().done);
}
if (isAll) {
  const Math = { floor: x => "floor " + x, abs: globalThis.Math.sqrt };
  for (let n = 0; n < 3; n++) console.log(Math.floor(n / 2), Math.abs(n * 2));
}
