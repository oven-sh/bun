// The bytes of a long text.

import { check, isWide, made, n, show } from "./subject.mjs";

const bytes = Buffer.from(made(n - 2 * isWide * 2 - !isWide));
const far = [n - 1, n - 9, n, 2 ** 29, 2 ** 30 - 1, 2 ** 30, 2 ** 31, 2 ** 32];
const ends = b => b.length + ":" + b.subarray(0, 4).join() + ":" + b.subarray(-6).join();

check("index", () => far.map(at => bytes[at] + ":" + bytes.at(at) + ":" + bytes.at(-at)).join());
check("store", () => {
  const b = new Uint8Array(n);
  for (const at of far) ((b[at] = 7), b[at]++);
  return far.map(at => b[at]).join();
});
check("numbers", () =>
  [bytes.readUInt32LE(n - 4), bytes.readDoubleBE(n - 8), bytes.readInt16BE(n - 2), bytes.readBigUInt64LE(n - 8)].join(),
);
check("numbers-behind", () => bytes.readUInt32LE(n - 3));
check("write", () => {
  const b = Buffer.alloc(n);
  return [b.writeUInt32BE(258, n - 6), b.write("abc", n - 2), b.write("ff", n - 6, "hex"), ends(b)].join();
});
check("view", () => {
  const view = new DataView(bytes.buffer, 1);
  return view.byteLength + ":" + view.getUint32(n - 5);
});
check("units", () => ends(new Uint16Array(bytes.buffer, 0, n >> 1)) + ends(new Float64Array(bytes.buffer, 0, n >> 3)));
check("search", () =>
  [
    bytes.indexOf("Tail"),
    bytes.indexOf(84),
    bytes.lastIndexOf("Head"),
    bytes.indexOf(32, n - 2),
    bytes.includes("?"),
  ].join(),
);
check("subarray", () =>
  far
    .map(at => bytes.subarray(at).length + ":" + bytes.subarray(at).byteOffset + ":" + bytes.slice(0, at).length)
    .join(),
);
check(
  "text",
  () =>
    bytes.toString("utf8", n - 9) +
    bytes.toString("hex", n - 3, n) +
    bytes.toString("base64", n - 3) +
    show(bytes.toString("latin1", 1)),
);
check("copy", () => {
  const b = Buffer.allocUnsafe(n);
  return [bytes.copy(b), b.equals(bytes), ends(b.copyWithin(1, 0)), Buffer.compare(b, bytes)].join();
});
check("set", () => {
  const b = new Uint8Array(bytes);
  return (b.set([1, 2], n - 2), b.set(bytes.subarray(0, 2), n - 4), ends(b.reverse()));
});
check("fill", () => ends(Buffer.alloc(n, "abc").fill(1, n - 2)));
check("concat", () => ends(Buffer.concat([bytes.subarray(n >> 1), bytes.subarray(0, n >> 1)])));
check("twice", () => ends(Buffer.concat([bytes, bytes])));
check("slice", () => ends(new Uint8Array(bytes.buffer.slice(1))));
check("loop", () => {
  let sum = 0;
  for (let at = 0; at < bytes.length; at++) if (bytes[at] !== 120) sum += at;
  return sum;
});
check("find", () => bytes.findLastIndex(x => x === 84) + ":" + bytes.findIndex(x => x === 84));
