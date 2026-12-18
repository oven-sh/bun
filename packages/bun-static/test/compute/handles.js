// What static code does with the engine's buffers, arrays and long strings without a request.
import v8 from "node:v8";
const own = process.argv.length > 2 ? x => v8.deserialize(v8.serialize(x)) : x => x;
function attempt(f) {
  try {
    const result = f();
    return Object.is(result, -0) ? "-0" : String(result);
  } catch (error) {
    return error.name;
  }
}
if (process.argv.length > 2) {
  const b = own(Buffer.alloc(12, 0x9c));
  const v = new DataView(b.buffer, b.byteOffset + 1, 10);
  // prettier-ignore
  const accesses = [
    (at, x) => b.writeUInt8(x, at), at => b.readInt8(at), (at, x) => b.writeInt16BE(x, at), at => b.readUint16LE(at),
    (at, x) => b.writeUInt32LE(x, at), at => b.readInt32BE(at), (at, x) => b.writeInt32BE(x, at), at => b.readUInt32BE(at),
    (at, x) => b.writeFloatLE(x, at), at => b.readFloatLE(at), (at, x) => b.writeDoubleBE(x, at), at => b.readDoubleBE(at),
    at => b.readUIntLE(at, 3), (at, x) => v.setInt8(at, x), at => v.getUint8(at), (at, x) => v.setUint16(at, x, at),
    (at, x) => v.getInt16(at, x), (at, x) => v.setInt32(at, x, true), at => v.getUint32(at), (at, x) => v.setFloat32(at, x),
    at => v.getFloat32(at), (at, x) => v.setFloat64(at, x, "little"), at => v.getFloat64(at, {}), at => v.getFloat16(at),
  ];
  for (const at of [0, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, -1, -0, 0.5, NaN, 2 ** 32, "1", undefined])
    for (const x of [0, -0, 200, -129, 40000, 1.5, -1, 2 ** 31, 2 ** 32, 1e40, -Infinity, NaN, "7"])
      console.log(accesses.map(f => attempt(() => f(at, x))).join(), b.toString("hex"));
  b.readInt32BE = b.readUInt8;
  v.getUint32 = b.readUInt32BE;
  console.log(accesses.map(f => attempt(() => f(1, 100))).join());
  const gone = new DataView(own(new ArrayBuffer(8)));
  const detach = () => gone.buffer[process.argv[2].replace(/.*/, "trans") + "fer"]();
  for (let n = 0; n < 3; n++) (console.log(attempt(() => gone.getUint8(0))), n === 1 && detach());

  const texts = Array.from({ length: 6 }, (_, n) => "aあ"[n % 2].repeat(n * 9000 + 1024) + n);
  for (let n = 0; n < 200; n++) {
    const at = ((n * n) % 7) % 6;
    if (n % 9 === 0) texts[at] += n;
    if (Bun.peek(texts[at]) !== texts[at] || Bun.stringWidth(texts[at]) < texts[at].length)
      console.log("wrong text", n);
  }
}

// prettier-ignore
const walks = [
  (a, f) => a.forEach(f), (a, f) => a.map(f, "self"), (a, f) => Object.keys(a.map(f)), (a, f) => a.filter(f), (a, f) => a.some(f),
  (a, f) => a.every(f), (a, f) => a.find(f), (a, f) => a.findIndex(f), (a, f) => a.reduce((s, x, n) => s + f(x, n, a)),
  (a, f) => a.reduce((s, x, n, all) => `${s}${f(x, n, all)}`, undefined), a => a.map(1), a => a.map(String),
];
const fail = () => {
  throw new RangeError();
};
for (const walk of process.argv.length > 2 ? walks : [])
  for (const list of [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [, "a", 2n, , 7.5, [8], null, undefined, 9, , ,], new Array(12)])
    for (const step of [
      x => x > 6,
      () => true,
      (x, a) => void a.pop(),
      (x, a) => a.push(1) > 14,
      x => x > 6 && fail(),
    ]) {
      const [a, seen] = [own(list), []];
      function f(x, n, all) {
        return (seen.push(x, n, all === a, this), step(x, a));
      }
      console.log(
        attempt(() => walk(a, f)),
        seen.join(),
      );
    }

const numbers = own(Array.from({ length: 12345 }, (_, n) => n));
let sum = 0;
for (const key in numbers) sum += numbers[key] * key.length;
console.log(
  sum,
  ["0", "00", "01", "1:", "1/", "9 ", "1e1", "12344", "12345", "99999999", "1\xb1", "1\xca", "あ12".slice(1), ""]
    .map(key => `${key in numbers} ${numbers[key]}`)
    .join(),
);

for (const View of process.argv[2] ? [Int32Array, Float64Array, BigInt64Array] : []) {
  const view = new View(new SharedArrayBuffer(160, { maxByteLength: 320 }));
  view[3] = "-7";
  view.buffer.grow(200);
  console.log([1, ...view].join());
}
