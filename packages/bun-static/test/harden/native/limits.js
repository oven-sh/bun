// Results whose length is about the greatest there is, or would wrap around. Each grows in step with a count, so two small ones say what to expect.

import path from "node:path";
import { below, pick, reseed, times } from "./data.js";

const UNITS = ["a", "a", "\0", '"', "é", "ß", "€", "ﬃ", "😀", "\ud800", "a\n", "%", "/a"];
/** It takes no room until it is read. */
function sumOf(piece, count) {
  let sum = "";
  for (; count > 1; count >>= 1) [sum, piece] = [count & 1 ? sum + piece : sum, piece + piece];
  return sum + piece;
}
const json = (p, n) => JSON.stringify(Array(n).fill(p));
// prettier-ignore
const MAKERS = {
  sum: sumOf, anotherSum: sumOf, json, anotherJSON: json, repeat: (p, n) => p.repeat(n), pad: (p, n) => "".padEnd(n * p.length, p), join: (p, n) => Array(n).fill(p).join(pick(["", "\n", "€"])), separator: (p, n) => Array(n + 1).fill("").join(p),
  concat: (p, n) => "".concat(...Array(n).fill(p)), appended: (p, n) => Array(n).fill(p).reduce((s, x) => s + x), prepended: (p, n) => Array(n).fill(p).reduce((s, x) => x + s), keys: (p, n) => JSON.stringify(times(n, () => ({ [p]: 1 }))),
  indented: (p, n) => JSON.stringify(Array(n).fill(p), null, 1), replaced: (p, n) => "x".repeat(n).replaceAll(pick(["x", /x/g]), pick([p, () => p])), matched: (p, n) => p.replace(pick([p, /^[^]*/]), "$&".repeat(n)),
};
// prettier-ignore
const USES = {
  none: s => s, same: s => s, twice: s => s + s, thrice: s => s + "é" + s + s, nine: s => `${s}${s}${s}${s}-${s}${s}${s}${s}${s}`, list: s => Array(9).fill(s).join(), more: s => s + "some more", wider: s => "€" + s, part: s => s.slice(1, -1) + "abc",
  quoted: s => JSON.stringify(s), nested: s => JSON.stringify([s, s, s]), parsed: s => JSON.parse(JSON.stringify(s)), size: s => Buffer.byteLength(s), sizeOfJSON: s => Buffer.byteLength(JSON.stringify([s])), bytes: s => Buffer.from(s), encoded: s => new TextEncoder().encode(s),
  units: s => Buffer.from(s, "utf16le"), decoded: s => Buffer.from(s, "latin1").toString(pick(["utf8", "hex", "base64"])), buffers: s => Buffer.concat(Array(9).fill(Buffer.from(s, "latin1"))), upper: s => s.toUpperCase(), found: s => (s + "!").indexOf("!"),
  joined: s => path.join(...Array(9).fill(s.toWellFormed())), around: s => ("x" + s).replace("x", "$'".repeat(8)),
};

export function reachLimit() {
  const seed = +process.argv[2];
  reseed(seed, 0);
  const [maker, use, unit] = [pick(Object.keys(MAKERS)), pick(Object.keys(USES)), pick(UNITS)];
  const [piece, limit, more] = [
    unit.repeat(pick([1 << 16, 1 << 16, 65535, 300000])),
    2 ** pick([29, 29, 30, 31, 32, 32]),
    below(2),
  ];
  function facts(count) {
    reseed(seed, 1);
    const x = USES[use](MAKERS[maker](piece, 3 * count));
    return typeof x === "number" ? [x, ""] : [x.length, `${x.slice(0, 9)}${x.slice(-99)}`];
  }
  const [[first, ends], [second]] = [facts(1), facts(2)];
  const count = Math.floor((limit - first) / (second - first)) + 1 + more;
  console.log(maker, use, JSON.stringify(unit), piece.length, count);
  try {
    const [length, itsEnds] = facts(count);
    if (length !== first + (count - 1) * (second - first) || itsEnds !== ends) throw new Error("the result is wrong");
  } catch (error) {
    if (!(error instanceof RangeError) && error.code !== "ERR_STRING_TOO_LONG") throw error;
  }
}
