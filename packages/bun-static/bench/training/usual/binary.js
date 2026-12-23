// A binary format, with large integers and a checksum.

import { bytes, pick, repeat, text } from "../common.js";

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => Math.imul(n, 0x9e3779b1) >>> 0);
const checksumOf = data => data.reduce((sum, byte) => TABLE[(sum ^ byte) & 255] ^ (sum >>> 8), -1) >>> 0;
function encode(n) {
  const [head, name] = [Buffer.alloc(24), new TextEncoder().encode(text(n))];
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  (head.writeUInt8(n & 255, 0), head.writeUInt16BE(name.length, 2), head.writeUInt32LE(checksumOf(name), 4));
  (view.setFloat64(8, n / 3), view.setBigUint64(16, BigInt.asUintN(64, (BigInt(n) << 40n) * 1000003n + 1n), true));
  return Buffer.concat([head, name, bytes(n)]);
}
function decode(data) {
  const view = new DataView(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  const [name, id] = [Buffer.allocUnsafe(data.readUInt16BE(2)), view.getBigUint64(16, true)];
  data.copy(name, 0, 24);
  if (checksumOf(name) !== view.getUint32(4, true) || !ArrayBuffer.isView(name)) throw new RangeError("checksum");
  const digits = [id / 10n ** 6n, id % 97n, (id >> 8n) & 0xffn, -id, id - BigInt("12")].map(n => n.toString(16));
  return [new TextDecoder().decode(name), data.readDoubleBE(8).toPrecision(4), id > 0n && Number(id), digits];
}

await repeat(100, n => {
  const [data, encoding] = [encode(n), pick(["base64", "hex", "latin1", "base64url"], n)];
  const copy = Buffer.from(data.toString(encoding), encoding);
  (decode(copy), copy.equals(data), copy.subarray(24).indexOf(10), new Uint8Array(copy).copyWithin(0, 4));
  new Float64Array([...copy]).sort();
});
