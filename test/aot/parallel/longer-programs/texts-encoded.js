// A program that runs for a while: texts and bytes in five encodings.
const { Buffer } = require("node:buffer");
let mixed = 0;
const texts = ["plain", "héllo wörld", "日本語テキスト", "😀👍🏽 mixed", "", "\u0000\ud800 lone"];
for (let i = 0; i < 4000; i++) {
  const t = texts[i % 6] + i;
  for (const enc of ["utf8", "utf16le", "latin1", "base64", "hex"]) {
    const b = Buffer.from(t, enc === "base64" || enc === "hex" ? "utf8" : enc);
    const s = b.toString(enc);
    mixed = (mixed * 33 + s.length + b.length + (s.charCodeAt(i % (s.length || 1)) || 0)) >>> 0;
  }
  const bytes = new TextEncoder().encode(t);
  const back = new TextDecoder().decode(bytes);
  if (back !== t.toWellFormed()) throw new Error("differs at " + i);
  mixed = (mixed + bytes[bytes.length - 1]) >>> 0;
}
console.log(mixed);
const b = Buffer.alloc(64);
for (let i = 0; i < 16; i++) {
  b.writeUInt32LE((i * 1000003) >>> 0, i * 4);
}
let sum = 0;
for (let r = 0; r < 20000; r++) {
  sum = (sum + b.readUInt32LE((r * 4) % 64) + b.readInt16BE(r % 62) + b.indexOf(r & 255)) % 1e9;
}
console.log(
  sum,
  b.swap32().toString("hex").slice(0, 20),
  b.equals(Buffer.from(b)),
  Buffer.concat([b, b], 70).length,
  b.subarray(1, 3).buffer === b.buffer,
  Buffer.compare(b, Buffer.alloc(1)),
  b.toString("base64url").length,
);
const decoder = new TextDecoder("utf-8", { fatal: true });
try {
  decoder.decode(new Uint8Array([255]));
} catch (e) {
  console.log(e.name);
}
const parts = new TextDecoder();
let out = "";
for (const byte of new TextEncoder().encode("日本😀")) out += parts.decode(Uint8Array.of(byte), { stream: true });
console.log(
  out + parts.decode(),
  btoa("abc"),
  atob("YWJj"),
  encodeURIComponent("é&"),
  escape("é"),
  structuredClone(new Map([[1, b.subarray(0, 2)]])).get(1).length,
);
