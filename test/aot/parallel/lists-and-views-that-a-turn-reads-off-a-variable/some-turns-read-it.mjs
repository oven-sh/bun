// STATISTIC: ArrayOrUint8ArrayLoopsVersioned >= 2
const at = JSON.parse('"f"');
const seen = JSON.parse(
  '{"numbers":[1.5,2,3.25,4],"whole":[1,2,3,4],"texts":["a","b","c","d"],"mixed":[1,"b",3.5,null]}',
);
let list = seen.numbers;
const fixed = seen.whole;
let calls = 0;
const touch = i => {
  calls++;
  if (calls === 9 && i === 1) list[2] = "x";
};
const T = {
  skips: {
    f(out) {
      let s = 0;
      for (let i = 0; i < 4; i++) {
        if (i === out) continue;
        s += list[i];
      }
      return s;
    },
  },
  pairs: {
    f() {
      let s = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i !== j) s += fixed[j] - list[i];
      return s;
    },
  },
  calls: {
    f() {
      let s = 0;
      for (let i = 0; i < list.length; i++) {
        touch(i);
        s += list[i];
      }
      return s;
    },
  },
  never: {
    f(out) {
      let s = 0;
      for (let i = 0; i < 4; i++) if (out === "never") s += late[i];
      return s;
    },
  },
  early: {
    f(out) {
      let s = 0;
      for (let i = 0; i < 4; i++) if (i !== out) s += late[i];
      return s;
    },
  },
  stores: {
    f(out) {
      let s = 0;
      for (let i = 0; i < 4; i++) {
        if (i === out) list = fixed;
        if (i > 0) s += list[i];
      }
      return s;
    },
  },
};
const run = (name, ...given) => {
  try {
    return String(T[name][at](...given));
  } catch (error) {
    return error.name;
  }
};
for (let turn = 0; turn < 30; turn++) (run("skips", turn & 3), run("pairs"), run("never", 1));
console.log(run("never", 1), run("early", 1), run("early", 9));
const late = seen.numbers;
const kinds = [
  seen.numbers,
  seen.whole,
  seen.texts,
  seen.mixed,
  new Float64Array([1.5, 2, 3, 4]),
  new Uint8Array([1, 2, 3, 4]),
  Buffer.from([9, 8, 7, 6]),
  "1234",
  { 0: 1, 1: 2, 2: 3, 3: 4, length: 4 },
  [1, , 3, 4],
  [1, 2],
  Object.freeze([1, 2, 3, 4]),
  new Proxy([1, 2, 3, 4], {}),
  null,
  undefined,
];
for (const kind of kinds) {
  for (const name of ["skips", "pairs", "calls", "never", "early"]) {
    list = kind;
    console.log(name, run(name, 2), run(name, 9));
  }
  list = kind;
  console.log(run("stores", 2), run("stores", 9));
}
console.log(calls, seen.numbers.join());
