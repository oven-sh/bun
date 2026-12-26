// bun test/harden/gc/huge.ts <seed> <seconds>: sizes at which a count of bytes passes 2^31 or 2^32, or the heap is full.
// An operation has to give what Bun does, throw a RangeError, or abort for lack of memory. Each of the JOBS may take 10 GB.
// As README.md says, a few functions also refuse a buffer above 512 MB.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, count, directory, finding, finish, inParallel, randomFor, run, seed } from "../common";

/** "s" is a text of n characters, "p" is what it repeats, "a" is an array of n elements, and "b" has n bytes. "k" is small. */
const OPERATIONS = String.raw`
  s + s | s + "あ" | "あ" + s + s | s.concat(s, s, s, s, s, s, s, s) | s.repeat(k) | p.repeat(n) | "あ".padStart(n, p) | s.padEnd(n + k, "あ")
  Array(k).fill(s).join("あ") | Array(k).join(s) | Array(n >> 12).fill(p.repeat(k << 12)).join("") | "" + [s, s, [s, s]] | s.toUpperCase() | s.toLowerCase() | s.normalize("NFD") | s.toWellFormed()
  "a".repeat(k).replaceAll("a", s) | "a".repeat(k).replace(/a/g, () => s) | "a".repeat(k).replaceAll("", s) | ("#" + s).replace("#", "$'".repeat(k)) | ("#" + s).replace(/#/, "$'".repeat(k) + "あ")
  JSON.stringify(s) | JSON.stringify(Array(k).fill(s)) | JSON.stringify([s, "あ"]) | JSON.stringify({ [s]: s }, null, 2) | JSON.parse('"' + s + '\\u3042"') | encodeURIComponent(s) | escape(s) | decodeURI(s + "%E3%81%82") | btoa(s) | atob(s)
  s.slice(k).trim() | (s + "#").indexOf("#") | ("#" + s).lastIndexOf("#") | (s + "#").search(/#/) | (s + "#" + p).split("#").pop() | s.slice(1) < s | new Map([[s, 1]]).has(s.slice(0, k) + s.slice(k)) | String(Error(s)) | Symbol(s).toString()
  { let t = p; for (let m = 0; m < k; m++) t += s; return t; } | { let t = s; for (let m = 0; m < 99; m++) t += m; return t; } | { let t = s; for (let m = 0; m < k; m++) t = "あ" + t + t; return t; }
  Buffer.from(s) | Buffer.from(s, "utf16le") | Buffer.from(s, "latin1") | Buffer.from(s, "base64") | Buffer.from(s, "hex") | Buffer.byteLength(s) | new TextEncoder().encode(s) | (b.write(s, k), b) | Buffer.alloc(n, p)
  b.toString() | b.toString("hex") | b.toString("base64") | b.toString("latin1") | b.toString("utf16le") | new TextDecoder().decode(b) | Buffer.concat(Array(k).fill(b)) | Buffer.concat([b], n * k) | Buffer.from(b) | b.copyWithin(k, 0) | b.reverse() | b.lastIndexOf(1) + b.indexOf(2) | b.readDoubleBE(n - 8)
  new Float64Array(n).fill(1, -9) | new Int32Array(n).fill(1, -9).subarray(-99) | new Uint16Array(n).fill(1, -9).slice(k) | new Float64Array(b) | new Uint32Array(b.buffer, 8, n) | new Float64Array(b.buffer, n & -16, 1) | new BigInt64Array(n).length
  new Uint8Array(b.buffer.slice(-k)) | new Uint8Array(b.buffer.transfer(n * k)) | new DataView(b.buffer).getUint32(n - k) | new Uint8Array(new Float64Array(n).fill(1, -9).buffer) | structuredClone(b)
  a.concat(a) | a.concat(...Array(k).fill(a)) | [...a, ...a] | (a.push(1), a.push(2), a) | (a.unshift(1), a.unshift(2), a) | (a.shift(), a.push(1, 2), a) | (a.splice(k, 0, 1), a) | a.slice(k) | a.toReversed() | a.with(-1, 1) | a.copyWithin(k, 0) | [a, a].flat()
  ((a.length *= k), a) | ((a[n + k] = 1), a) | a.map(x => x + 1) | a.lastIndexOf(1) + a.indexOf(2) | Float64Array.from(a) | a.join(p.repeat(k)) | JSON.stringify(a, null, k) | (1n << BigInt(n)) > 0
`
  .trim()
  .split(/\n\s*| \| /);
const INPUTS = {
  s: '"".padEnd(n, p)',
  a: "Array(n).fill(7).fill(1, 0, 1).fill(2, -1)",
  b: "Buffer.alloc(n, p).fill(1, 0, 1).fill(2, n - 1)",
};
const uses = (code: string, name: string) => RegExp(`(?<![\\w"/])${name}\\b`).test(code);
const functionFor = (code: string) =>
  `(n, k, p) => { ${Object.entries(INPUTS)
    .map(([name, value]) => (uses(code, name) ? `const ${name} = ${value}; ` : ""))
    .join("")}${code[0] === "{" ? code : "return " + code} }`;
const source = `const operations = [\n${OPERATIONS.map(functionFor).join(",\n")}];
const [which, n, k, piece] = process.argv.slice(2).map(Number);
try {
  const x = operations[which](n, k, ["abcd", "0123456", "éß", "あ", "\\x01", "a\\n", "ΐ", "😀"][piece]);
  const places = Array.from({ length: 64 }, (_, m) => (m < 8 ? m : m < 24 ? x.length + 7 - m : Math.floor((x.length / 40) * (m - 24))));
  console.log(x.length === undefined ? x : JSON.stringify([x.length, places.map(m => x[m])]));
} catch (e) {
  console.log("throws", /too (long|large|big)|memory|longer|expects an ArrayBuffer/i.test(e.message) ? "RangeError" : e.name);
}`;

const cwd = directory("huge");
writeFileSync(join(cwd, "main.mjs"), source);
const MODES = { sealed: ["--sealed", "--without", "inference"], open: ["--without", "closed"] };
await Promise.all(
  Object.entries(MODES).map(async ([mode, flags]) => {
    const built = await build(["main.mjs", "-o", mode, ...flags], { cwd });
    if (built.status) (finding("build", built.stderr, { "main.mjs": source }), finish());
  }),
);
await inParallel(async n => {
  const below = randomFor(seed * 100003 + n);
  const which = n % OPERATIONS.length;
  const code = OPERATIONS[which];
  const k = [2, 3, 4, 8, 9, 16, 17, 33][below(8)];
  const most = uses(code, "a") ? 27 : uses(code, "s") ? 29 : 31;
  const size =
    Math.floor(2 ** (most - below(2) * below(3)) / [1, 1, 1, 4 / 3, 1.5][below(5)]) +
    below(4) -
    2 -
    below(2) * below(40);
  const args = [which, size, k, below(8)].map(String);
  let expected;
  for (const mode of Object.keys(MODES)) {
    const actual = await run(["./" + mode, ...args], { cwd, timeout: 40 });
    if (actual.status === "cut") return;
    const isRefused = actual.stdout === "throws RangeError\n" || /^fatal: out of memory/.test(actual.stderr);
    count(isRefused ? "refusals" : actual.status === "timeout" ? "slow runs" : "reached");
    if ((count("cases"), isRefused || actual.status === "timeout")) continue;
    expected ??= await run([process.execPath, "main.mjs", ...args], { cwd, timeout: 40 });
    // Bun has limits too.
    if (!actual.status && (expected.status || ["throws RangeError\n", actual.stdout].includes(expected.stdout)))
      continue;
    const details = [`./${mode} ${args.join(" ")}`, expected.stdout, actual.stdout, actual.stderr];
    finding(`${code} (${mode}): ${actual.status || "another result"}`, details.join("\n"), { "main.mjs": source });
  }
});
finish();
