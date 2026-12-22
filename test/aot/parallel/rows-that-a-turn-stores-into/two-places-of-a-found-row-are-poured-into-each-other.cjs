// Each turn finds its row in a list of rows, reads two places of it and stores into both: the row is asked once at its first read, and what fails behind a store runs the rest of the turn as written. Rows of fractions, of whole numbers, with holes, short, frozen, shared, missing, views.
"use strict";
function pour(rows, n, at, much) {
  for (let k = 0; k < n; k++) {
    const held = rows[k][at + 2];
    rows[k][at + 2] = held - rows[k][at] * much;
    rows[k][at] = rows[k][at] + held / 2 - much;
  }
  return rows;
}
function pourDown(rows, n, at, much) {
  let k = n;
  while (k-- > 0) {
    const a = rows[k][at];
    rows[k][at] = a * much - rows[k][at + 1];
    rows[k][at + 1] = rows[k][at] * 0.25 + a;
    rows[k][at] = rows[k][at] - 1;
  }
  return rows;
}
function table() {
  return [
    [0.5, 1.5, 2.5, 3.5],
    [4.25, -1, 0.125, 8],
    [1e3, 2.75, -3.5, 0.75],
    [9.5, 8.5, 7.5, 6.5],
  ];
}
const show = rows =>
    rows
      .map(r =>
        r === null || typeof r !== "object"
          ? String(r)
          : Array.from(r, v =>
              Object.is(v, -0) ? "-0" : typeof v === "number" ? Math.round(v * 1e6) / 1e6 : String(v),
            ).join(","),
      )
      .join(" / "),
  told = (f, rows, ...rest) => {
    let end = "";
    try {
      f(rows, ...rest);
    } catch (error) {
      end = " " + error.constructor.name;
    }
    return show(rows) + end;
  };
for (let k = 0; k < 120; k++) {
  pour(table(), 4, k & 1, 0.5);
  pourDown(table(), 4, k % 3, 2);
}
console.log(told(pour, table(), 4, 0, 0.25));
console.log(told(pourDown, table(), 4, 1, 3));
console.log(told(pour, table(), 0, 0, 1), told(pour, table(), -2, 0, 1));
console.log(told(pour, table(), 5, 1, 1));
console.log(told(pourDown, table(), 2.5, 0, 1));
const changes = {
  whole: t => {
    t[1] = [1, 2, 3, 4];
  },
  counts: t =>
    t.forEach((r, i) => {
      t[i] = [i, 1, 2, 3];
    }),
  hole: t => {
    delete t[1][2];
  },
  first: t => {
    delete t[2][0];
  },
  short: t => {
    t[2].length = 2;
  },
  text: t => {
    t[1][2] = "8";
  },
  word: t => {
    t[2][0] = "w";
  },
  none: t => {
    t[3][2] = undefined;
  },
  big: t => {
    t[1][0] = 2n;
  },
  nan: t => {
    t[1][2] = NaN;
  },
  zero: t => {
    t[0] = [-0, 0, -0, 0];
  },
  frozen: t => {
    Object.freeze(t[2]);
  },
  shut: t => {
    Object.defineProperty(t[1], 0, { writable: false });
  },
  missing: t => {
    t[2] = null;
  },
  gone: t => {
    delete t[1];
  },
  same: t => {
    t[2] = t[1];
  },
  view: t => {
    t[1] = new Float32Array([1, 2, 3, 4]);
  },
  bytes: t => {
    t[2] = new Uint8Array([1, 2, 3, 250]);
  },
  record: t => {
    t[1] = { 0: 1, 2: 3, length: 4 };
  },
  word2: t => {
    t[1] = "abcd";
  },
  far: t => {
    t[2][500] = 1;
  },
  object: t => {
    t[1][0] = { valueOf: () => 16 };
  },
  proxy: t => {
    t[1] = new Proxy(t[1], {});
  },
  heir: t => {
    t[1] = Object.setPrototypeOf([1, , , 4], { __proto__: Array.prototype, 2: 64 });
  },
};
for (const name of Object.keys(changes))
  for (const f of [pour, pourDown]) {
    const t = table();
    changes[name](t);
    console.log(name, told(f, t, 4, 0, 0.5));
  }
for (const much of ["2", null, undefined, NaN, -0, Infinity, 1n, { valueOf: () => 4 }, Symbol("m")])
  console.log(told(pour, table().slice(0, 2), 2, 0, much), told(pourDown, table().slice(0, 2), 2, 0, much));
for (const at of ["0", 1.5, -1, 2, 3, 9, null, NaN, "1x"])
  console.log(told(pour, table().slice(0, 2), 2, at, 1), told(pourDown, table().slice(0, 2), 2, at, 1));
let calls = 0;
const turns = table();
Object.defineProperty(turns[1], 2, {
  get() {
    calls++;
    if (calls === 1) turns[2] = [1, 1, 1, 1];
    return 10;
  },
  set(v) {
    calls += 100;
    turns[3][0] = "set " + v;
  },
  configurable: true,
});
console.log(told(pour, turns, 4, 0, 0.5), calls);
const given = [];
const loud = table();
Object.defineProperty(loud, 2, {
  get() {
    given.push(given.length);
    return given.length & 1 ? [1, 2, 3, 4] : [5, 6, 7, 8];
  },
  enumerable: true,
});
console.log(told(pour, loud, 4, 0, 1), given.length);
const held = new Proxy(table(), {
  get(o, k) {
    given.push(String(k));
    return o[k];
  },
});
given.length = 0;
try {
  pour(held, 2, 0, 1);
} catch {}
console.log(given.join(" "));
console.log(told(pour, table().concat([[7]]), 5, 0, 1), told(pour, [], 1, 0, 1));
