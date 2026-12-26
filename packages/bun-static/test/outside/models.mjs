// Buffers and views whose lengths are the addresses of shapes, in place of promises, generators and timers.
import { types } from "node:util";

const [first, count] = process.argv.slice(2).map(Number);
const SIZE_OF_SHAPE = 36;
const { next } = (function* () {})();
const uses = [
  async x => (await x) === x,
  x => Promise.resolve(x) === x,
  x => Promise.prototype.then.call(x),
  x => next.call(x),
  x => [clearTimeout(x), types.isPromise(x), types.isGeneratorObject(x)],
  x => x.byteLength >= first,
  x => x.slice(-2).byteLength,
];
const seen = new Map();
async function use(name, x) {
  for (const [n, f] of uses.entries()) {
    let result;
    try {
      result = await f(x);
    } catch (error) {
      result = error.name;
    }
    const key = `${name} ${n} ${result}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
}
async function main() {
  const lengths = Array.from({ length: count }, (_, n) => first + SIZE_OF_SHAPE * n);
  // In parts, the others are the engine's. This one is not, though it is longer than any view of bytes.
  await use("longest", new Float64Array(2 ** 28).buffer);
  for (const length of lengths) {
    const buffer = new ArrayBuffer(length);
    await use("buffer", buffer);
    await use("adopted", (length % 8 ? new Int32Array(length / 4) : new Float64Array(length / 8)).buffer);
    await use("end", new Uint8Array(buffer, length - 8));
  }
  const most = lengths.at(-1);
  const [plain, shared, bytes] = [new ArrayBuffer(most), new SharedArrayBuffer(most), Buffer.allocUnsafeSlow(most)];
  const resizable = new ArrayBuffer(8, { maxByteLength: most });
  const tracking = new Uint8Array(resizable);
  for (const length of lengths) {
    await use("view", new Uint8Array(plain, 0, length));
    await use("shared", new Int8Array(shared, 0, length));
    await use("data", new DataView(plain, 0, length));
    await use("Buffer", bytes.subarray(0, length));
    resizable.resize(length);
    await use("resizable", resizable);
    await use("tracking", tracking);
  }
  console.log([...seen].join("\n"));
}
main();
