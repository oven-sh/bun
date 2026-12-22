// f.apply(o, view), Reflect.apply, Reflect.construct: views of every kind, heirs, own lengths, detached and resized buffers, lengths that change while they are read, too many numbers.
const item = v =>
  typeof v === "bigint" ? v + "n" : Object.is(v, -0) ? "-0" : typeof v === "object" && v ? "o" : String(v);
function list(...all) {
  return all.length + ":" + all.map(item).join();
}
function four(a, b, c, d) {
  return [a, b, c, d].map(item).join() + "/" + arguments.length;
}
class Box {
  constructor(...all) {
    this.all = all;
  }
  get text() {
    return this.all.map(item).join();
  }
}
class Heir extends Uint8Array {
  get length() {
    return 2;
  }
}
class Plain extends Float64Array {}
const makers = [
  () => new Uint8Array([1, 2, 255]),
  () => new Int8Array([-1, 127]),
  () => new Uint8ClampedArray([300, -5, 7]),
  () => new Int16Array([1, -32768]),
  () => new Uint16Array([65535, 65, 0x4e2d]),
  () => new Int32Array([2147483647, -1]),
  () => new Uint32Array([4294967295, 1]),
  () => new Float32Array([0.5, NaN, -0]),
  () => new Float64Array([1e300, -0, NaN, 3]),
  () => new Float16Array([1.5, 2]),
  () => new BigInt64Array([1n, -2n]),
  () => new BigUint64Array([3n]),
  () => new Uint8Array(0),
  () => new Heir([9, 8, 7]),
  () => new Plain([1.5, 2.5]),
  () => Object.defineProperty(new Uint8Array([5, 6, 7]), "length", { value: 1 }),
  () => Object.assign(new Uint8Array([5, 6]), { extra: 1 }),
  () => Object.setPrototypeOf(new Uint8Array([5, 6]), { length: 1 }),
  () => Object.setPrototypeOf(new Uint8Array([5, 6]), null),
  () => {
    const b = new ArrayBuffer(4);
    const v = new Uint8Array(b);
    v.fill(4);
    b.transfer();
    return v;
  },
  () => {
    const b = new ArrayBuffer(4, { maxByteLength: 8 });
    const v = new Uint8Array(b);
    b.resize(7);
    return v;
  },
  () => {
    const b = new ArrayBuffer(6, { maxByteLength: 8 });
    const v = new Uint8Array(b, 2, 4);
    b.resize(3);
    return v;
  },
  () => Buffer.from("text"),
  () => new Uint8Array(new SharedArrayBuffer(3)),
  () => new DataView(new ArrayBuffer(2)),
  () => [1, , 3],
  () => ({ length: 2, 0: "x" }),
];
const calls = [
  v => list.apply(null, v),
  v => four.apply({}, v),
  v => Math.max.apply(Math, v),
  v => Math.min.apply(null, v),
  v => String.fromCharCode.apply(null, v),
  v => String.fromCharCode.apply(String, v.subarray ? v.subarray(1) : v),
  v => {
    const out = [];
    out.push.apply(out, v);
    return out.map(item).join();
  },
  v => {
    const out = [0];
    Array.prototype.push.apply(out, v);
    return out.length;
  },
  v => Reflect.apply(list, undefined, v),
  v => Reflect.construct(Box, v).text,
  v => new Box(...v).text,
  v => [].concat.apply([], v).map(item).join(),
  v => "".concat.apply("<", v),
  v => Function.prototype.apply.call(list, null, v),
  v => list.call.apply(list, v),
  v => Array.apply(null, v).length,
  v => Array.of.apply(Array, v).map(item).join(),
  v => Date.UTC.apply(Date, v),
  v => list.bind(null, "b").apply(null, v),
  v => (() => 7).apply(null, v),
  v => [3, 1, 2].splice.apply([3, 1, 2], v).length,
  v => parseInt.apply(null, v),
];
const lines = [];
for (let round = 0; round < 3; round++)
  for (const make of makers)
    for (const f of calls) {
      let line;
      try {
        line = item(f(make()));
      } catch (error) {
        line = error.name;
      }
      lines.push(line);
    }
const chunk = new Uint8Array(200);
for (let k = 0; k < 200; k++) chunk[k] = 32 + (k % 90);
let text = "";
for (let i = 0; i < 200; i += 50) text += String.fromCharCode.apply(null, chunk.subarray(i, i + 50));
lines.push(text);
const wide = new Uint16Array(64);
for (let k = 0; k < 64; k++) wide[k] = 0x4e00 + k;
let shown = "";
for (let i = 0; i < 40; i++) shown = String.fromCharCode.apply(null, wide);
lines.push(shown);
for (const size of [60000, 65536, 100000, 5e6]) {
  let line;
  try {
    line = Math.max.apply(null, new Uint16Array(size));
  } catch (error) {
    line = error.name;
  }
  lines.push(size + " " + (line === 0 || line === "RangeError"));
}
const tricky = {
    get length() {
      order.push("length");
      return 2;
    },
    get 0() {
      order.push("0");
      return 1;
    },
    get 1() {
      order.push("1");
      return 2;
    },
  },
  order = [];
lines.push(list.apply(null, tricky), order.join());
console.log(lines.join("\n"));
