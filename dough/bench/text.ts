"use dough";
// usage: text [filter]   bench/text-bun.js does the same with Bun's own
import { latin1, makeLatin1, storeLatin1, utf16, utf8Length, withLatin1 } from "dough";
import { crc32 } from "../bun/hash/checksums.ts";
import { decodeLoosely, Digits, encode, encodedLength } from "../bun/simd/base64.ts";
import { decodeHex, encodeHex } from "../bun/simd/hex.ts";
import { isUtf8 } from "../bun/simd/utf8.ts";

const filter = process.argv.at(2) ?? "";
let sink = 0;

function time(name: string, bytes: int, run: () => int): void {
  if (!name.includes(filter)) return;
  let best = Infinity;
  let batch = 2;
  for (let round = 0; round < 6; round++) {
    const start = performance.now();
    let count = 0;
    for (; performance.now() - start < 40; count += batch) for (let i = 0; i < batch; i++) sink ^= run();
    if (count > 10000) batch = 256;
    best = Math.min(best, (performance.now() - start) / count);
  }
  console.log(name.padEnd(24), (bytes / best / 1e6).toFixed(2) + " GB/s");
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const names = ["ascii", "latin1", "cyrillic", "chinese", "emoji"];
const samples = ["The quick brown fox jumps. ", "Le cœur déçu mais l'âme plutôt naïve ".replace("œ", "oe"), "Съешь же ещё этих булок, ", "天地玄黄，宇宙洪荒。 ab ", "😀😁 a😂🤣😃"];
for (const size of [65536, 200]) {
  for (const [i, sample] of samples.entries()) {
    const bytes = encoder.encode(sample.repeat(1 + Math.floor(size / utf8Length(sample))));
    const text = decoder.decode(bytes);
    const out = new Uint8Array(bytes.length);
    const name = names[i] + " " + size;
    time("valid " + name, bytes.length, () => (isUtf8(bytes) ? 1 : 0));
    time("decode " + name, bytes.length, () => decoder.decode(bytes).length);
    time("encode " + name, bytes.length, () => encoder.encodeInto(text, out).written);
    time("length " + name, bytes.length, () => utf8Length(text));
    if (i > 1) time("formed " + name, text.length * 2, () => (text.isWellFormed() ? 1 : 0));
  }
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = Math.imul(i, 2654435761) >>> 13;
  const out = new Uint8Array(size);
  const base64 = (): string => makeLatin1(encodedLength(size, true), to => encode(bytes, to, Digits.Standard));
  const hex = (): string => makeLatin1(size * 2, to => encodeHex(bytes, to));
  const inBase64 = base64(), inHex = hex(), inLines = inBase64.split("").map((c, i) => (i % 76 === 75 ? c + "\n" : c)).join("");
  time("base64 enc " + size, size, () => base64().length);
  time("base64 dec " + size, size, () => withLatin1(inBase64, from => decodeLoosely(from, out)) ?? 0);
  time("base64 lines " + size, size, () => withLatin1(inLines, from => decodeLoosely(from, out)) ?? 0);
  time("hex enc " + size, size, () => hex().length);
  time("hex dec " + size, size, () => withLatin1(inHex, from => decodeHex(from, out)) ?? 0);
  time("crc32 " + size, size, () => crc32(bytes, 0) | 0);
  time("utf16 dec " + size, size, () => utf16(bytes).length);
  const wide = utf16(bytes), narrow = latin1(encoder.encode("ab".repeat(size >> 1) + "c!"));
  time("narrow " + size, size, () => storeLatin1(out, 0, wide));
  const other = decoder.decode(encoder.encode("aя".repeat(size >> 2) + "c!"));
  time("index byte " + size, size, () => narrow.indexOf("!"));
  time("index bytes " + size, size, () => narrow.indexOf("bc!"));
  time("last byte " + size, size, () => narrow.lastIndexOf("?"));
  time("index unit " + size, size, () => other.indexOf("!"));
  time("index units " + size, size, () => other.indexOf("яc!"));
}
if (sink === 123456789) console.log(sink);
