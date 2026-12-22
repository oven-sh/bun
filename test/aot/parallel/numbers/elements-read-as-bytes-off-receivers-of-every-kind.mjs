// STATISTIC: UntypedKeyGenericAccessesHinted >= 1
// Elements that are read as bytes, off receivers of every kind.
const N = Number(process.argv[2] || 3);
const out = [];
function varint(buf, pos) {
  let v = buf[pos] & 127;
  if (buf[pos++] < 128) return v;
  v |= (buf[pos] & 127) << 7;
  if (buf[pos++] < 128) return v;
  return v | (buf[pos] << 14);
}
function word(buf, at) {
  return ((buf[at] << 24) | (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3]) >>> 0;
}
function high(buf, at) {
  return buf[at] >= 128;
}
function low(buf, at) {
  return 128 > buf[at];
}
function mask(buf, at) {
  return buf[at] & 128;
}
function left(buf, at) {
  return 127 & buf[at];
}
class Reader {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }
  byte() {
    return this.buf[this.pos++] & 127;
  }
  long() {
    const b = this.buf;
    let n = 0,
      k = 0,
      x;
    do {
      x = b[this.pos++];
      n |= (x & 127) << k;
      k += 7;
    } while (x & 128);
    return n;
  }
}
const u8 = new Uint8Array([200, 3, 255, 128, 127, 0, 1, 9]);
const resizable = new ArrayBuffer(8, { maxByteLength: 16 });
new Uint8Array(resizable).set(u8);
const tracked = new Uint8Array(resizable),
  detached = new Uint8Array([1, 2, 3]);
structuredClone(detached.buffer, { transfer: [detached.buffer] });
class Sub extends Uint8Array {}
let gets = 0;
const receivers = [
  u8,
  Buffer.from(u8),
  new Sub(u8),
  tracked,
  new Uint8Array(u8.buffer, 2, 3),
  detached,
  new Uint8Array(0),
  new Int8Array(u8),
  new Uint8ClampedArray(u8),
  new Uint16Array([300, 2, 65535, 128]),
  new Int32Array([-1, 2 ** 31 - 1, 128, 127]),
  new Float64Array([1.5, 200.5, NaN, -0]),
  new BigInt64Array(0),
  [200, 3, 255, 128],
  [200.5, 3.25, -1, 1e20],
  [1, , 3],
  ["200", "x", true, null],
  [],
  [2 ** 32 + 5, -(2 ** 31)],
  "text",
  "",
  { 0: 200, 1: 5, length: 2 },
  {
    get 0() {
      gets++;
      return 250;
    },
  },
  Object.create([9, 250]),
  new Proxy([200, 1], {}),
  function f(a, b) {},
  (function () {
    return arguments;
  })(200, 1),
  new String("ab"),
  5,
  true,
  Object.freeze([130, 1]),
  new DataView(new ArrayBuffer(4)),
  [
    {
      valueOf() {
        return 200;
      },
    },
    {
      valueOf() {
        throw new RangeError("v");
      },
    },
  ],
  [1n, 2n],
];
const keys = [0, 1, 3, 7, 8, -1, 1.5, NaN, "0", "1", "length", -0, 2 ** 31, 2 ** 32, undefined];
const run = f => {
  try {
    const r = f();
    return typeof r + ":" + String(Object.is(r, -0) ? "-0" : r);
  } catch (e) {
    return e.constructor.name;
  }
};
for (let t = 0; t < N; t++) {
  for (const r of [...receivers, null, undefined])
    for (const k of keys) {
      const line = [varint, word, high, low, mask, left].map(f => run(() => f(r, k))).join();
      if (t === N - 1) out.push(line);
    }
  for (const r of receivers) {
    const line = run(() => {
      const x = new Reader(r);
      return [x.byte(), x.byte(), x.pos].join();
    });
    if (t === N - 1) out.push(line);
  }
}
for (const r of [u8, [200, 3, 1], new Sub(u8)]) out.push(run(() => new Reader(r).long()));
resizable.resize(2);
out.push(
  run(() => varint(tracked, 1)),
  run(() => word(tracked, 0)),
);
resizable.resize(0);
out.push(run(() => varint(tracked, 0)));
console.log(out.join("\n"), gets);
