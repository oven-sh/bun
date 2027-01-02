import { createHash } from "node:crypto";
import { below, pick, report, text } from "./random.js";
const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];
const position = () => (below(4) ? below(10) : pick(undefined, -1, 1.5, NaN, "1", null, 99));
const bytes = () => Buffer.from(Array.from({ length: below(12) }, () => pick(below(256), 97, 0xef, 0xbb, 0xbf)));
for (let round = 0; round < 200; round++) {
  const s = pick(
    text(9, "a", "F", "0", "9"),
    text(9, "z", "+", "_", "=", "A", " "),
    text(5, "é", "古", "😀", "\ud800", "﻿", "a"),
  );
  const encoding = pick(undefined, "utf8", "hex", "base64", "base64url", "latin1", "ascii", "utf16le", "HEX", "nope");
  const [a, b, x, y, z] = [bytes(), bytes(), position(), position(), position()];
  const value = pick(below(300), -below(200), 2 ** 31, 2 ** 32, 0.5, NaN, "7");
  [
    () => Buffer.from(s, encoding),
    () => a.toString(encoding),
    () => a.toString(encoding, x, y),
    () => Buffer.byteLength(s, encoding),
    () => Buffer.isEncoding(encoding),
    () => Buffer.alloc(x),
    () => Buffer.alloc(3, value),
    () => Buffer.alloc(5, s, encoding),
    () => Buffer.concat([a, b], x),
    () => Buffer.concat([a, pick(b, s)]),
    () => [a.write(s), a],
    () => [a.write(s, encoding), a],
    () => [a.write(s, x, encoding), a],
    () => [a.write(s, x, y, encoding), a],
    () => [a.copy(pick(a, b), x, y, z), a, b],
    () => b.fill(value, x, y),
    () => [a.equals(b), a.compare(b), a.compare(a)],
    () => a.readInt8(x),
    () => a.readUint16LE(x),
    () => a.readInt16BE(x),
    () => a.readUInt32BE(x),
    () => a.readInt32LE(x),
    () => a.readFloatBE(x),
    () => a.readDoubleLE(x),
    () => [a.writeUInt8(value, x), a],
    () => [a.writeInt16LE(value, x), a],
    () => [a.writeUInt32BE(value, x), a],
    () => [a.writeInt32LE(value, x), a],
    () => [a.writeDoubleBE(value, x), a],
    () =>
      [createHash("md5"), createHash("sha1"), createHash("sha256"), createHash("sha512")].map(h =>
        h.update(a).update(s, encoding).update(new Uint16Array(b)).digest(encoding),
      ),
    () => !!createHash("md5").update(x),
    () => (h => [h.digest(), h.digest()])(createHash("md5")),
    () => unescape(text(9, "%", "u", "4", "e", "00", "g")),
    () => [encoder.encode(s), decoder.decode(encoder.encode(s)), decoder.decode(b)],
  ].forEach((f, n) => report([n, s, encoding, `${x} ${y} ${z} ${value}`], f));
}
