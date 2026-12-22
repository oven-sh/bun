// Accesses to an array of either kind inside a stretch that is told apart already: the build stopped.
const show = v =>
  Object.is(v, -0)
    ? "-0"
    : typeof v === "bigint"
      ? v + "n"
      : typeof v === "string"
        ? JSON.stringify(v.slice(0, 60))
        : typeof v === "function"
          ? "fn"
          : typeof v === "symbol"
            ? "sym"
            : v && typeof v === "object"
              ? v.seen
                ? "obj"
                : v.length >= 0
                  ? "[" +
                    Array.from({ length: Math.min(v.length, 40) }, (_, i) => (i in v ? show(v[i]) : "")).join() +
                    (v.length > 40 ? ".." + v.length : "") +
                    "]"
                  : "{" +
                    Object.keys(v)
                      .map(k => k + ":" + show(v[k]))
                      .join() +
                    "}"
              : String(v);
let total = 0,
  calls = 0;
const vo = (n, f) => ({
  seen: 1,
  valueOf() {
    calls++;
    if (f) f(this);
    return n;
  },
  toString() {
    return "s" + n;
  },
});
class Acc {
  sum = 0;
  count = 0;
  list = [];
  #p = 0;
  static st = 0;
  get p() {
    return this.#p;
  }
  addP(l) {
    for (let i = 0; i < l.length; i++) this.#p += l[i];
    return this.#p;
  }
  addS(l) {
    for (const v of l) {
      this.sum += v;
      this.count++;
    }
    return this.sum;
  }
  addT(l, t) {
    for (let i = 0; i < l.length; i++) {
      this.sum += l[i];
      if (i === t) throw new Error("t");
      Acc.st += l[i];
    }
    return this.sum;
  }
}
const less = (a, b) => a < b,
  same = (a, b) => a === b,
  keep = v => v > 2;
const ch1 = e => (e instanceof TypeError ? "TE" : e instanceof RangeError ? "RE" : String(e && e.message));
async function f3(a, b, rows, n, k, x, o, tr, cb) {
  let s = 0.5,
    c = 0,
    d = 0,
    m = a[0],
    p = -1,
    cap = 0,
    u = 0;
  const q = [];
  for (let i = n; i-- > 0;) {
    for (let j = 0; j < a.length; j++) {
      rows[i][j] += rows[j][i];
      if (a[j + 1] & 1) q.push(j);
      if (j % 3 === 1) {
        c += 2;
      }
    }
    if (a[i + 1] <= a[i + 1]) c++;
  }
  return [s, c, d, m, p, q, cap];
}
const CB = [
  () => {},
  () => {},
  (i, a) => {
    if (i === 2 && a.push) a.push(1);
  },
  (i, a) => {
    if (i === 1 && a.pop) a.pop();
  },
  (i, a, b, o) => {
    o.sum = "cb";
  },
  (i, a) => {
    if (i === 2) throw new Error("cb");
  },
  (i, a, b, o) => {
    if (i === 1) Object.freeze(o);
  },
  (i, a) => {
    if (i === 1 && Array.isArray(a)) a.length = 1;
  },
];
(async () => {
  let r, A, B, RR, O;
  A = Array.from({ length: 9 }, (_, i) => i * 1.5 - 4);
  B = Array.from({ length: 9 }, (_, i) => i * 1.5 - 4);
  RR = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  O = new Acc();
  try {
    r = await f3(A, B, RR, 3, 1, 3, O, -1, CB[0]);
    console.log("f3 0", show(r));
  } catch (e) {
    console.log("f3 0", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = [1, 2, 3, 4, 5, 6].slice();
  B = [0, 1, 0, 1, 1];
  RR = Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => i * 4 + j + 0.5));
  O = new Acc();
  try {
    r = await f3(A, B, RR, 2, 1, 1.5, O, -1, CB[0]);
    console.log("f3 1", show(r));
  } catch (e) {
    console.log("f3 1", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = Array.from({ length: 9 }, (_, i) => i * 1.5 - 4);
  B = [1, 2, 3, 4, 5, 6].slice();
  RR = Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => i * 4 + j));
  O = new Acc();
  try {
    r = await f3(A, B, RR, 12, 1, -2, O, -1, CB[0]);
    console.log("f3 2", show(r));
  } catch (e) {
    console.log("f3 2", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = (() => {
    const l = [1, 2, 3];
    l[Symbol.iterator] = function* () {
      yield 7;
      yield 8;
    };
    return l;
  })();
  B = (() => {
    const l = [1, 2, 3];
    l[Symbol.iterator] = function* () {
      yield 7;
      yield 8;
    };
    return l;
  })();
  RR = ["ab", "cd", "ef"];
  O = { sum: 1.5, count: 0, list: [] };
  try {
    r = await f3(A, B, RR, undefined, undefined, 2.5, O, 0, CB[0]);
    console.log("f3 3", show(r));
  } catch (e) {
    console.log("f3 3", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = [1, "x", null, undefined, 2.5];
  B = [-1, -2, -3, -2147483648];
  RR = [
    [1, 2],
    [3.5, 4],
    ["a", "b"],
  ];
  O = { sum: 1.5, count: 0, list: [] };
  try {
    r = await f3(A, B, RR, 5, vo(2), 4294967295, O, 0, CB[3]);
    console.log("f3 4", show(r));
  } catch (e) {
    console.log("f3 4", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = new Float64Array([1.5, -0, NaN, 4]);
  B = new Float32Array(5);
  RR = ["ab", "cd", "ef"];
  O = new Acc();
  try {
    r = await f3(A, B, RR, vo(2), -1, 1, O, -1, CB[3]);
    console.log("f3 5", show(r));
  } catch (e) {
    console.log("f3 5", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = new Float64Array([1.5, -0, NaN, 4]);
  B = { length: 3, 0: 1, 1: 2, 2: 3 };
  RR = Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => i * 4 + j));
  O = new Acc();
  try {
    r = await f3(A, B, RR, -1, "q", 1e300, O, 0, CB[7]);
    console.log("f3 6", show(r));
  } catch (e) {
    console.log("f3 6", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = Array(4);
  B = (() => {
    const l = [1, 2, 3, 4];
    Object.defineProperty(l, 2, {
      get() {
        l.push(9);
        return 5;
      },
      set(v) {
        total++;
      },
      configurable: true,
    });
    return l;
  })();
  RR = [
    [vo(1), 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  O = new Acc();
  try {
    r = await f3(A, B, RR, 5, 1e300, -3, O, 2, CB[0]);
    console.log("f3 7", show(r));
  } catch (e) {
    console.log("f3 7", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = [
    1,
    vo(2, () => {
      total = "t";
    }),
    3,
  ];
  B = [1n, 2n];
  RR = [
    [1, , 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  O = { sum: 1.5, count: 0, list: [] };
  try {
    r = await f3(A, B, RR, 3, NaN, -Infinity, O, -1, CB[0]);
    console.log("f3 8", show(r));
  } catch (e) {
    console.log("f3 8", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  A = Array.from({ length: 12 }, (_, i) => i);
  B = new Float64Array([1.5, -0, NaN, 4]);
  RR = ["ab", "cd", "ef"];
  O = { sum: 1.5, count: 0, list: [] };
  try {
    r = await f3(A, B, RR, 2, 7, true, O, 2, CB[2]);
    console.log("f3 9", show(r));
  } catch (e) {
    console.log("f3 9", ch1(e));
  }
  console.log(show(A), show(B), show(RR), show(O), show(total), calls);
  total = 0;
  {
    const z = new Acc();
    for (const l of [
      [NaN, 1, 2.5],
      [1, 2, 3, 4, 5, 6].slice(),
      new Float64Array([1.5, -0, NaN, 4]),
      [1],
      new Float64Array([1.5, -0, NaN, 4]),
    ])
      try {
        console.log(show(z.addP(l)), show(z.addS(l)), show(z.p));
      } catch (e) {
        console.log(ch1(e), show(z), show(z.p));
      }
    for (const q of [-1, 0, 2])
      try {
        console.log(show(z.addT([1, 2, 3], q)));
      } catch (e) {
        console.log(ch1(e), show(z), show(Acc.st));
      }
  }
})();
