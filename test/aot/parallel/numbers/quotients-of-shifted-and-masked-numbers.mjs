const at = JSON.parse('"f"');
const n = JSON.parse("16");
const read = JSON.parse("[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]");
const view = new Float64Array(read);
const show = x => (Object.is(x, -0) ? "-0" : String(x));
const T = {
  doubled: {
    f() {
      let s = 0;
      for (let len = 2; len <= n; len <<= 1)
        for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) s += view[i + k] * 3 - view[i + k + len / 2];
      return s;
    },
  },
  odd: {
    f() {
      const out = [];
      for (let len = 3; len < 100; len <<= 1) out.push(len / 2, view[len / 2]);
      return out;
    },
  },
  quarter: {
    f() {
      const out = [];
      for (let len = 2; len < 100; len <<= 1) out.push(len / 4, read[len / 4]);
      return out;
    },
  },
  wraps: {
    f() {
      const out = [];
      for (let len = 2, i = 0; i < 34; i++, len <<= 1) out.push(len / 2);
      return out;
    },
  },
  negative: {
    f() {
      const out = [];
      for (let len = -2, i = 0; i < 33; i++, len <<= 1) out.push(len / 2);
      return out;
    },
  },
  masked: {
    f(x) {
      return [(x & 12) / 4, (x & 12) / 8, (x & ~3) / 4, (x & ~1) / -2, (x & ~3) / 3];
    },
  },
  shifted: {
    f(x) {
      return [(x << 3) / 8, (x << 3) / 16, (x << 33) / 2, (x << 32) / 2];
    },
  },
  joined: {
    f(x) {
      let y = 4;
      if (x > 5) y = 6;
      else if (x > 2) y = x << 1;
      return [y / 2, y / 4];
    },
  },
  handed: {
    f(x) {
      let y = 4;
      if (x > 5) y = x;
      return y / 2;
    },
  },
  counted: {
    f() {
      const out = [];
      for (let len = 2, i = 0; i < 4; i++, len += 3) out.push(len / 2);
      return out;
    },
  },
};
for (let turn = 0; turn < 40; turn++)
  for (const name of Object.keys(T))
    for (const x of [0, 1, -1, 3, 5, 7, 12, -12, 2 ** 31 - 1, -(2 ** 31), 2.5, "6", null]) {
      const given = [T[name][at](x)].flat().map(show).join();
      if (turn === 39) console.log(name, String(x), given);
    }
