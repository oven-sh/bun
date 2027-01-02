import { createHash, createHmac } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { format } from "node:util";
import { below, pick, report, text } from "./random.js";
const some = () => text(6, "a", "B", "10", "9", "é", "e\u0301", "古", "😀", "\ud800", "ﬁ", " ", "\ufeff", "\ufffd");
const noise = () =>
  Buffer.from(text(8, "41", "c3", "a9", "e0", "ed", "f0", "9f", "80", "efbbbf", "ff", "c0", "f5"), "hex");
for (let round = 0; round < 600; round++) {
  const [a, b, bytes] = [some(), some(), below(2) ? noise() : Buffer.from(some())];
  const [i, size] = [below(5), 1 + below(6)];
  const chunks = [bytes.subarray(0, i), bytes.subarray(i, i + 1), bytes.subarray(i + 1)];
  const algorithm = pick("md5", "sha1", "sha224", "sha256", "sha384", "sha512");
  const out = Buffer.alloc(9);
  [
    (d = new StringDecoder(pick("utf8", "hex", "binary"))) => chunks.map(c => d.write(c)).concat(d.end()),
    (d = new TextDecoder("utf-8", { fatal: !below(3), ignoreBOM: !below(3) })) =>
      chunks.map(c => d.decode(c, { stream: true })).concat(d.decode()),
    () => [JSON.stringify(new TextEncoder().encodeInto(a, out.subarray(i))), out.toString("hex")],
    () => [
      a.localeCompare(b),
      a.localeCompare(b, "en", { numeric: !below(2), sensitivity: pick("base", "accent", "case", undefined) }),
    ],
    () => [
      a.normalize(pick("NFC", "NFD", "NFKC", "NFKD")),
      a.isWellFormed(),
      a.toWellFormed(),
      escape(a),
      ((below(1e7) - 5e6) >> (i * 4)).toLocaleString(),
    ],
    () => [
      Buffer.from(a, "ucs2").toString("hex"),
      bytes.toString("utf16le", i),
      btoa(bytes.toString("latin1")),
      atob(bytes.toString("base64")),
    ],
    () => [atob(text(6, "QQ", "Q", "=", " ", "-", "QUJD"))],
    () => [
      bytes.indexOf("a"),
      bytes.lastIndexOf(0xa9),
      bytes.includes(chunks[1]),
      bytes.indexOf("é", i),
      bytes.lastIndexOf(chunks[1], i),
      bytes.indexOf(b),
    ],
    () => [
      out.writeIntBE(below(1e6) - 5e5, i, size),
      out.readUIntLE(i, size),
      out.readIntBE(i, size),
      `${out.readBigInt64LE(1)}`,
    ],
    () => [
      createHash(algorithm).update(a).update(bytes).digest("hex"),
      createHmac(algorithm, b.repeat(i * 9))
        .update(a)
        .digest("base64"),
    ],
    () => [format(text(4, "%s", "%d", "%%", "% ", "a", "%"), pick(a, i, -0, 1.5, null), pick(b, size))],
    (date = new Date(below(1.9e6) * 1e6)) => [`${date}`, date.toDateString(), date.toTimeString()],
  ].forEach((f, n) => report([n, a, b, i, bytes.toString("hex")], f));
}
