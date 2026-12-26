// Each case prints whether its data is intact, and its peak in megabytes.
import { normalize, relative } from "node:path";
import { peak } from "./peak.mjs";

const [name, scale = "1"] = process.argv.slice(2);
let seed = 1;
const below = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;

/** 100 MB in pieces, which are replaced at random. */
async function pieces(least, most) {
  const noise = Buffer.alloc(1 << 20);
  for (let n = 0; n < noise.length; n++) noise[n] = below(256);
  const count = Math.ceil((scale * 2e8) / (least + most));
  const kept = [];
  const textOf = ({ from, to }) => noise.toString("latin1", from, to);
  const isIntact = x => (x.bytes ? noise.subarray(x.from, x.to).equals(x.bytes) : x.text === textOf(x));
  for (let n = 0; n < 4 * count; n++) {
    const from = below(1e6);
    const piece = { from, to: from + least + below(most - least), text: "", bytes: null };
    if (n % 3 === 0) piece.bytes = new Uint8Array(noise.subarray(from, piece.to));
    else piece.text = textOf(piece);
    // Only a view of its end keeps this one.
    if (n % 30 === 1) [piece.text, piece.from] = [piece.text.slice(-99), piece.to - 99];
    const at = n < count ? n : below(count);
    if (n >= count && !isIntact(kept[at])) return false;
    kept[at] = piece;
    if (n % 100 === 0) await null;
  }
  return kept.every(isIntact) && new Uint8Array(least).every(x => !x);
}
function pairs() {
  const text = "ab cd ef ".repeat(1e4 * scale);
  const kept = [];
  for (let n = 0; n < 300; n++) kept.push(n % 2 ? text.split(" ") : text.match(/\w+/g));
  return kept.every(list => list.join(" ").trim() === text.trim());
}
function values() {
  const text = JSON.stringify(Array.from({ length: 3e4 * scale }, (_, n) => "role" + (n % 50)));
  const kept = [];
  for (let n = 0; n < 300; n++) kept.push(JSON.parse(text));
  return kept.every(list => JSON.stringify(list) === text);
}
async function rows() {
  const tags = n => (n % 9 ? ["one"] : ["]", 1, 2, 3].slice(0, n % 5));
  const text = JSON.stringify(
    Array.from({ length: 5e3 * scale }, (_, n) => ({ ["key" + (n % 3)]: n, kind: "row", tags: tags(n) })),
  );
  const kept = [];
  for (let n = 0; n < 300; n++) kept.push(name === "rows" ? JSON.parse(text) : await new Response(text).json());
  const grows = ({ tags }) => tags.push(7, 8, 9) && tags.at(-3) === 7;
  return kept.every(list => JSON.stringify(list) === text) && kept.at(-1).every(grows);
}
function copies(size, change) {
  const text = Buffer.alloc(size, "abcdefg").toString();
  const kept = [];
  for (let n = 0; n < (6e8 * scale) / size; n++) kept.push(change(text, n));
  return kept.every((x, n) => n % 29 || x.replace("<" + n + ">", "") === text);
}
function lists() {
  const [a, b] = [[], []];
  for (let n = 0; n < 8.5e6; n++) (a.push(n + 0.5), b.push(n + 0.25));
  return a.every((x, n) => x === n + 0.5 && b[n] === n + 0.25);
}
function cache() {
  const kept = [];
  for (let n = 0; n < 4e6; n++) kept[n < 1e6 ? n : below(1e6)] = { n, list: [n, n + 0.5], name: "entry " + n };
  return kept.every(x => x.list[0] === x.n && x.name === "entry " + x.n);
}
/** Most of them are outside the heap. */
function buffers() {
  const kept = [];
  for (let n = 0; n < 6e4; n++) kept[n < 1e4 ? n : below(1e4)] = new Uint32Array(25e3).fill(n);
  return kept.every(x => x[0] === x[24999]);
}
const repeated = (text, count) => text.repeat(count * scale);
function run() {
  if (name === "pairs") return pairs();
  if (name === "values") return values();
  if (name === "rows" || name === "results") return rows();
  if (name === "sums") return copies(3000, (text, n) => text + ("<" + n + ">"));
  if (name === "edits") return copies(4e4, (text, n) => text.slice(0, 12e3 + n) + "<" + n + ">" + text.slice(12e3 + n));
  if (name === "paths") {
    const text = repeated("/abc", 6e6);
    return (
      relative("/a", text) === ".." + text &&
      normalize("\u3042" + repeated("/", 2e7)) === "\u3042/" &&
      normalize(text + "//.") === text
    );
  }
  if (name === "escapes") {
    const piece = "a <\xe9\u3042\u{1f600}";
    const text = encodeURIComponent(repeated(piece, 3e6));
    return text.length === 34 * 3e6 * scale && text.endsWith(encodeURIComponent(piece + piece));
  }
  if (name === "numbers") {
    let sum = 0;
    for (const x of JSON.parse("[" + repeated("7,", 12e6) + "7]")) if (x === 7) sum++;
    return sum === 12e6 + 1;
  }
  if (name === "lists") return lists();
  if (name === "buffers") return buffers();
  if (name === "cache") return cache();
  const [least, most] = name.split("-");
  return pieces(+least, +most);
}
console.log(await run(), peak());
