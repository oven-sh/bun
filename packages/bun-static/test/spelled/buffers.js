import buffer from "node:buffer";
import { below, pick, report, text } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const encoding = () =>
  isWild && !below(9)
    ? pick("", "nothing", "buffer", null)
    : pick(
        "utf8",
        "UTF8",
        "latin1",
        "Binary",
        "ascii",
        "ASCII",
        "hex",
        "HEX",
        "base64",
        "Base64URL",
        "ucs2",
        "UTF-16LE",
      );
const word = () => text(12, "a", "b", "6", "1", "=", "-", "+", "\n", " ", pick("F", "é", "古", "😀", "\ud800"));
const bytes = (count = below(12)) => Buffer.from(Array.from({ length: count }, () => pick(97, 98, 97, 0, 195, 169)));
const at = most =>
  isWild ? pick(below(14), below(14), -below(4), 1.5, NaN, null, undefined, Infinity) : below(most + 1);
for (let i = 0; i < 400; i++) {
  const [s, e, b, c] = [word(), encoding(), bytes(), bytes(1 + below(3))];
  const [p, q, u, v] = [at(b.length), at(b.length), at(c.length), at(c.length)];
  const show = (name, f) => report(`${name} ${[s, e, b.toHex(), c.toHex(), p, q, u, v]}`, f);
  if (e && e !== "buffer") show("from", () => [Buffer.from(s, e), new Buffer(s, e), c.toString(e)]);
  show("new", () => [Buffer(c), new Buffer([i, 2]), Buffer.of(i), buffer.SlowBuffer(i & 7).length, new Buffer(i & 3)]);
  show("length", () => [Buffer.byteLength(s, e), Buffer.byteLength(s, s), Buffer.isEncoding(e), Buffer.isEncoding(p)]);
  show("write", () => [b.write(s, p, q, e), b.toHex(), b.write(s, e), b.toHex(), b.write(s), b]);
  const filler = isWild ? s : `ab${s}`;
  show("fill", () => [b.fill(filler, p, q, e).toHex(), b.fill(c, q).toHex(), b.fill(filler, p, e).toHex(), b.fill(s)]);
  show("fill whole", () => [b.fill(filler, e), Buffer.alloc(7, filler, e)]);
  show("compare", () => [b.compare(c, u, v, p, q), b.compare(c, u)]);
  show("copy", () => [b.copy(c, u, p, q), c.toHex(), b.copy(c, null, p / 2, 99), c]);
  const [part, from, kind] = [
    pick(text(3, "a", "b", "61"), 97, c),
    below(40) - 20,
    pick("utf8", "hex", "latin1", "base64"),
  ];
  const hay = bytes();
  show(`find ${[hay.toHex(), part, from, kind]}`, () => [
    hay.indexOf(part, from, kind),
    hay.lastIndexOf(part, from),
    hay.includes(part, kind),
  ]);
  show("slices", () => [b.utf8Slice(0, p), b.hexSlice(q), b.asciiSlice(), b.base64urlSlice(p), b.ucs2Slice(q)]);
  show("writes", () => [b.utf8Write(s, p), b.toHex(), b.hexWrite(s, 0, q), b.toHex(), b.ucs2Write(s, q), b]);
  show("swap", () =>
    bytes(isWild ? below(9) : 16)
      .swap16()
      .swap64()
      .swap32(),
  );
  show("tests", () => [
    buffer.isUtf8(c),
    buffer.isAscii(c),
    buffer.atob(buffer.btoa(b.latin1Slice()).replace(/=/g, "")),
  ]);
  const options = { alphabet: pick("base64", "base64url", undefined), omitPadding: below(2) };
  show("digits", () => [
    b.toBase64(options),
    Uint8Array.fromBase64(b.toBase64(options), options),
    Uint8Array.fromHex(b.toHex()),
  ]);
  if (!isWild) continue;
  show("loose", () => Uint8Array.fromBase64(s, options));
  show("loose hex", () => Uint8Array.fromHex(s));
  show("atob", () => atob(s));
  show("size", () => new Buffer(p, below(4) ? undefined : e));
}
