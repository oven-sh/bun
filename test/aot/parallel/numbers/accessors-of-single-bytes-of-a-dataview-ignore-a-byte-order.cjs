// The accessors of a DataView that read and write single bytes ignore a byte order, whatever it is.
"use strict";
const view = new DataView(new ArrayBuffer(16, { maxByteLength: 32 }), 0, 8);
const fixed = new DataView(new ArrayBuffer(8), 1);
let converted = 0;
const orders = [
  true,
  false,
  undefined,
  null,
  0,
  1,
  "",
  "x",
  {},
  Symbol("s"),
  1n,
  {
    valueOf() {
      converted++;
      return 1;
    },
  },
];
const places = [
  0,
  6,
  7,
  8,
  -1,
  1.5,
  "2",
  undefined,
  NaN,
  2 ** 31,
  {
    valueOf() {
      converted++;
      return 3;
    },
  },
];
const values = [0, 127, 128, 255, 256, -1, 1.9, NaN, "5", undefined, null, true];
const out = [];
const run = f => {
  try {
    return String(f());
  } catch (e) {
    return e.constructor.name;
  }
};
const read = (v, name, place, order) => v[name](place, order);
const write = (v, name, place, value, order) => v[name](place, value, order);
for (let t = 0; t < 20; t++) {
  for (const v of [fixed, view]) {
    for (const order of orders) {
      for (const place of places) {
        const line = [];
        for (const value of values)
          line.push(
            run(() => write(v, "setInt8", place, value, order)),
            run(() => write(v, "setUint8", place, value, order)),
            run(() => read(v, "getInt8", place, order)),
            run(() => read(v, "getUint8", place, order)),
          );
        line.push(
          run(() => read(v, "getInt16", place, order)),
          run(() => read(v, "getUint32", place, order)),
        );
        if (t === 19) out.push(line.join());
      }
    }
  }
}
for (const other of [new Uint8Array(4), {}, null])
  out.push(
    run(() => read(other, "getUint8", 0, true)),
    run(() => DataView.prototype.getUint8.call(other, 0, true)),
  );
console.log(out.join("\n"), converted);
