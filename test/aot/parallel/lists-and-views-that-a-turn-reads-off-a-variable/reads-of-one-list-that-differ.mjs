// STATISTIC: ArrayOrUint8ArrayLoopsVersioned >= 3
const at = JSON.parse('"f"');
const seen = JSON.parse(
  '{"numbers":[1.5,2,3.25,4],"whole":[1,2,3,4],"texts":["a","b","c","d"],"mixed":[1,"b",3.5,null]}',
);
let list = seen.numbers;
let calls = 0;
const touch = i => {
  calls++;
  if (calls === 40 && i === 1) list[2] = "x";
};
const T = {
  inner: {
    f() {
      let x,
        s = 0;
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 2; j++) x = list[i];
        s += list[i] * 2;
      }
      return s + ":" + x;
    },
  },
  innerAndCall: {
    f() {
      let x,
        s = 0;
      for (let i = 0; i < 4; i++) {
        touch(i);
        for (let j = 0; j < 2; j++) x = list[i];
        s += list[i] * 2;
      }
      return s + ":" + x;
    },
  },
  moved: {
    f(out) {
      let x,
        s = 0;
      for (let i = 0; i < 4; i++) {
        if (i === out) x = list[i];
        s += list[i] * 2;
      }
      return s + ":" + x;
    },
  },
  servedByFirst: {
    f() {
      let x,
        s = 0;
      for (let i = 0; i < 4; i++) {
        x = list[i];
        touch(i);
        s += list[i] * 2;
      }
      return s + ":" + x;
    },
  },
};
const names = Object.keys(T);
const run = (name, given) => {
  try {
    return String(T[name][at](given));
  } catch (error) {
    return error.name;
  }
};
for (let turn = 0; turn < 30; turn++) for (const name of names) run(name, turn & 3);
const kinds = [
  seen.numbers,
  seen.whole,
  seen.texts,
  seen.mixed,
  new Float64Array([1.5, 2, 3, 4]),
  new Uint8Array([1, 2, 3, 4]),
  "1234",
  { 0: 1, 1: 2, 2: 3, 3: 4 },
  [1, , 3, 4],
  [1, 2],
  Object.freeze([1, 2, 3, 4]),
  new Proxy([1, 2, 3, 4], {}),
  [1n, 2n],
  null,
  undefined,
];
for (const kind of kinds)
  for (const name of names) {
    list = kind;
    console.log(name, run(name, 2), run(name, 9));
  }
console.log(calls, seen.numbers.join());
