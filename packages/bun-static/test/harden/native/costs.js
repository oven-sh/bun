// What data can make of the time and the memory: one long and monotonous input for one reader, or one loop whose state grows.
// Bun goes first, and says how far it got. See "checkCost" in ../native.ts.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import querystring from "node:querystring";
import { StringDecoder } from "node:string_decoder";
import url from "node:url";
import util from "node:util";
import zlib from "node:zlib";
import { below, pick, reseed, times } from "./data.js";
import { digest } from "./world.js";

// A "#" is a counter.
const UNITS = [
  ...[
    "a",
    "a",
    "ab",
    "A",
    " ",
    "\n",
    "\r",
    "\r\n",
    "\t",
    "\0",
    "/",
    "../",
    "./",
    "a/",
    "a/../",
    "\\",
    "%",
    "%41",
    "%e6%bc%a2",
    "&",
    "&a=",
    "&a#=",
    "=",
    "+",
    ",",
    "a,",
    ";",
    ":",
    "-",
    ".",
    "a.",
    "@",
    "?",
  ],
  ...[
    "0",
    "9",
    "1e",
    "[",
    "]",
    "[],",
    "{",
    '{"a":',
    "(",
    "()",
    "|",
    "a|",
    "$",
    "$&",
    '"',
    '\\"',
    "\\u0041",
    "'",
    "<",
    "*",
    "- ",
    "a: ",
    "k#: v\n",
    "#\n",
    "#,",
    "line #\n",
    "# ",
    "%s",
    "\x1b",
    "\x1b[",
    "\x1b[1m",
    "\x1b[#ma",
  ],
  ...[
    "\x1b]8;;",
    "é",
    "ß",
    "\xa0",
    "€",
    "漢",
    "İ",
    "Σ",
    "ﬃ",
    "\u0301",
    "\u0301\u0323",
    "a\u0301",
    "🇯",
    "👩\u200d",
    "😀",
    "\ud83d",
    "\ude00",
    "\ufeff",
    "\u2028",
    "각",
    "ᄀ",
    "x".repeat(300) + "#" + "y".repeat(300) + "\n",
  ],
];
const MEMBERS = [
  ...[
    '{"k#":1}',
    '{"k#":1,"a":2,"b":3}',
    '{"a":1,"k#":{"k#":2}}',
    '{"#":1}',
    '{"#000":1}',
    '{"4294#":1}',
    '{"__proto__":{"a#":1}}',
    '{"漢#":"€"}',
    '{"a\\n#":1}',
    '{"toJSON":#,"length":#}',
  ],
  ...[
    "#",
    "-#.5e-300",
    '"#"',
    '"\\u6f22#"',
    '"a\\n€"',
    "[]",
    "{}",
    "[[[#]]]",
    "null",
    `"${"x".repeat(97)}"`,
    `"${"x".repeat(40)}#${"x".repeat(99)}"`,
    `{"${"k".repeat(200)}#${"k".repeat(200)}":1}`,
    "#.5",
    "#00000000000",
  ],
  "[".repeat(499) + "#" + "]".repeat(499),
  '{"a#":'.repeat(510) + 1 + "}".repeat(510),
  `{${Array.from({ length: 60 }, (_, n) => `"k${n}":1`)},"k#":1}`,
  `{"k#":1,${Array.from({ length: 60 }, (_, n) => `"k${n}":1`)}}`,
];
function filled(unit, size, between = "") {
  const [count, parts, way] = [Math.ceil(size / (unit.length + 4 * unit.includes("#"))), unit.split("#"), below(5)];
  const number = n => [n + 1, n + 1, count - n, (n + 1) * 1024, 1 + ((n * 7919) % count)][way];
  described.push(`${JSON.stringify(unit.slice(0, 40))} in order ${way}`);
  return parts.length === 1 && !between ? unit.repeat(count) : times(count, n => parts.join(number(n))).join(between);
}
const described = [];
const edge = () => (below(2) ? "" : pick(UNITS));
const text = size =>
  edge() +
  filled(pick(UNITS) + (below(4) ? "" : pick(UNITS)), size) +
  (below(4) ? "" : filled(pick(UNITS), size)) +
  edge();
function json(size) {
  const depth = pick([size >> 8, size >> 5, size >> 4, size >> 3]);
  return pick([
    () => `[${filled(pick(MEMBERS), size, ",")}${pick(["", "", ",", ',"€"', "," + pick(MEMBERS).replaceAll("#", 1)])}]`,
    () => `[${filled(pick(MEMBERS), size, ",")}]`,
    () => `{${filled(pick(['"k#":', '"#":', '"a":', '"-#":', '"#.5":']) + pick(MEMBERS), size, ",")}}`,
    () => (
      described.push("nested"),
      pick([
        ["[", "]"],
        ['{"a":', "}"],
        ['[1,{"a":"b","c":', "}]"],
      ])
        .map(end => end.repeat(depth))
        .join("1")
    ),
    () => JSON.stringify([text(size)]),
  ])();
}

const lines = s => s.split(/[\n, ]/);
const needle = s =>
  pick([
    s.slice(9, 9 + (s.length >> 7)) + "b",
    "b" + s.slice(9, 9 + (s.length >> 7)),
    s.slice(9, 99) + "b" + s.slice(9, 99),
    "b",
    s.slice(9, 11),
  ]);
const PATTERNS = [
  ...[
    /\s+/g,
    /^\s+|\s+$/g,
    /(.)*/s,
    /(?:a|b|\s|\W)*$/y,
    /^(?:[^"\\]|\\.)*$/,
    /^(.*?)(\d+)?$/m,
    /[^]*?b/y,
    /(?:.|\n)+/u,
    /\p{L}+|\p{M}/gu,
    /(?<=^|\n)./g,
    /\b\w+\b/g,
    /^.*b/gm,
    /.*b.*/,
    /b$/,
    /(a)\1*/gi,
  ],
  ...[
    /\x1b\[[0-9;]*m/g,
    /\r\n?/g,
    /^/gm,
    /(?:)/gu,
    /\/+$/,
    /[A-Z]/gi,
    /^(\w+\s?)*$/,
    /(?:(a)|(.))+?$/sy,
    /\p{RGI_Emoji}/gv,
    /.{1,80}(?:\s|$)/g,
    /(?=.*a)(?!.*b)./y,
    /\n{3,}/g,
    /[\ud800-\udfff]/g,
  ],
];
const pattern = () => (described.push(pick(PATTERNS)), described.at(-1));
const encoding = () => (
  described.push(pick(["utf8", "latin1", "utf16le", "hex", "base64", "base64url", "ascii"])),
  described.at(-1)
);
function piecemeal(whole, f) {
  let sum = 0;
  for (let at = 0, size = pick([1, 7, 300]); at < whole.length; at += size) sum += f(whole.slice(at, at + size)).length;
  return sum;
}
// prettier-ignore
const OF_TEXT = {
  indexOf: s => s.indexOf(needle(s)), lastIndexOf: s => s.lastIndexOf(needle(s)), split: s => s.split(needle(s)), replaceAll: s => s.replaceAll(needle(s), "$&€"), template: s => "abc".replace(/(b)/, s),
  bytesIndexOf: s => Buffer.from(s).indexOf(needle(s)), bytesLastIndexOf: s => Buffer.from(s).lastIndexOf(needle(s)), bytesIncludes: s => Buffer.from(s).includes(Buffer.from(needle(s))),
  test: s => pattern().test(s), exec: s => pattern().exec(s), match: s => s.match(pattern()), replace: s => s.replace(pattern(), "<$1>"), replaceBy: s => s.replace(pattern(), x => x.length), splitBy: s => s.split(pattern()),
  matchAll: s => Array.from(s.matchAll(/[^\n,]{1,9}/g), x => x.index), asPattern: s => new RegExp(s.slice(0, s.includes("(") ? 4000 : 30000)).test("ab"), escaped: s => new RegExp(RegExp.escape(s.slice(0, 30000)), "i").test(s),
  cases: s => [s.toLowerCase(), s.toUpperCase()], trim: s => s.trim(), normalize: s => s.normalize(pick(["NFC", "NFKD"])), collate: s => s.localeCompare(s + "a"), spread: s => [...s].length, wellFormed: s => s.toWellFormed(),
  graphemes: s => Array.from(new Intl.Segmenter().segment(s), x => x.index), firstGrapheme: s => times(300, n => new Intl.Segmenter().segment(s.slice(n))[Symbol.iterator]().next().value.segment.length),
  width: s => Bun.stringWidth(s), strip: s => [Bun.stripANSI(s), util.stripVTControlCharacters(s)], wrap: s => Bun.wrapAnsi(s, 80, { hard: true }), format: s => util.format(s, 1, "a"), inspect: s => util.inspect({ [s]: s }),
  numbers: s => [+s, parseFloat(s), parseInt(s), parseInt(s, 36)], bigint: s => BigInt(s.slice(0, 3e5)) % 97n, date: s => Date.parse(s), parse: s => JSON.parse(s), quoted: s => JSON.parse(`"${s}"`), stringify: s => JSON.stringify({ s }),
  yaml: s => Bun.YAML.parse(s), records: s => Bun.JSONL.parseChunk(Buffer.from(s)).values, version: s => Bun.semver.satisfies("1.0.0", s), key: s => ({ [s]: 1 })[s + ""], error: s => new Error(s).stack.length > s.length,
  encode: s => Buffer.from(s, encoding()), decode: s => Buffer.from(s, "latin1").toString(encoding()), atob: s => atob(s), uri: s => encodeURIComponent(s), fromUri: s => decodeURIComponent(s), unescape: s => unescape(escape(s) + s),
  decoder: (s, to = new TextDecoder()) => piecemeal(Buffer.from(s), x => to.decode(x, { stream: true })), nodeDecoder: (s, to = new StringDecoder(encoding())) => piecemeal(Buffer.from(s), x => to.write(x)),
  encodeInto: (s, to = new Uint8Array(99)) => times(3000, n => new TextEncoder().encodeInto(s.slice(n), to).read), write: (s, to = Buffer.alloc(99), as = encoding()) => times(3000, n => to.write(s.slice(n), as)),
  hash: s => [Bun.hash(s), createHash("sha256").update(s).digest()], gzip: s => zlib.gunzipSync(zlib.gzipSync(s)),
  path: (s, name = s.toWellFormed()) => [path.normalize(name), path.resolve("/", name), path.parse(name), path.relative("/" + name, "/a/" + name)], windowsPath: s => path.win32.normalize(s.toWellFormed()), exists: s => fs.existsSync(s),
  url: s => new URL(pick(["http://a/", "http://a/?", "http://", "file:///", "a:", "http://a:"]) + s).href, relativeUrl: s => new URL(s, "http://a/b/c").href, fileUrl: s => url.fileURLToPath(url.pathToFileURL("/" + s.toWellFormed())),
  parameters: s => ((s = new URLSearchParams(s)), s.sort(), s.delete("a"), [Object.fromEntries(s), `${s}`]), query: s => querystring.parse(s), header: s => new Headers({ a: s }).get("a"), headers: s => [...new Headers(lines(s).slice(0, 5000).map(x => ["a" + x, x]))],
  sort: s => lines(s).sort(), sortBy: s => lines(s).sort((a, b) => a.length - b.length), set: s => new Set(lines(s)), numberSet: s => new Set(lines(s).map(x => x * 2 ** 22)), groups: s => Object.groupBy(lines(s), x => x),
  table: s => lines(s).reduce((o, x) => ((o[x] = x), o), {}), sparse: s => lines(s).reduce((l, x) => ((l[+x] = x), l), []).length, singles: s => lines(s).map(x => ({ [x]: 1, a: 2 })), symbols: s => lines(s).map(Symbol.for).length,
  arguments: s => Math.max(...lines(s).slice(0, 1e5)), sum: s => lines(s).reduce((sum, x) => `(${sum}${x})`), rest: s => { let n = 0; while (s) (s = s.slice(s.indexOf(s[0], 1) >>> 0).trimStart()), n++; return n; },
};
const values = s => Object.values(JSON.parse(s));
// prettier-ignore
const OF_JSON = {
  parse: s => JSON.parse(s), revive: s => JSON.parse(s, (_, x) => x), records: s => Bun.JSONL.parseChunk(Buffer.from(s + "\n")).values, yaml: s => Bun.YAML.parse(s), cut: s => JSON.parse(s.slice(0, -1)),
  stringify: s => JSON.stringify(JSON.parse(s)), indent: s => JSON.stringify(JSON.parse(s), null, 1), replacer: s => JSON.stringify(JSON.parse(s), (_, x) => x), dated: s => JSON.stringify([JSON.parse(s), new Date(0)]),
  clone: s => structuredClone(JSON.parse(s)), equal: s => [Bun.deepEquals, util.isDeepStrictEqual].map(f => f(JSON.parse(s), JSON.parse(s))), inspect: s => util.inspect(JSON.parse(s)), text: s => `${JSON.parse(s)}`,
  spread: s => values(s).map(x => ({ id: 1, ...x })), merge: s => values(s).reduce((all, x) => Object.assign(all, x), {}), entries: s => Object.fromEntries(Object.entries(JSON.parse(s)).reverse()), flat: s => values(s).flat(Infinity),
  keys: s => values(s).map(x => { for (const key in x) return key; }), set: s => new Set(values(s)), empty: s => { const o = JSON.parse(s); for (const key in o) delete o[key]; return o; }, freeze: s => values(s).map(Object.freeze),
  clones: s => times(9, () => JSON.stringify(structuredClone([JSON.parse(s), below(2) && Object(1)])).length),
  pretty: s => Bun.JSONL.parseChunk(Buffer.from(values(s).map(x => `[\n${JSON.stringify(x)}\n]\n`).join(""))).values,
  // Each document has other keys, and none is kept.
  many: s => times(30, n => Object.keys(JSON.parse(s.replaceAll('"k', '"k' + n + "-"))).length),
};

const milliseconds = (used = process.cpuUsage()) => (used.user + used.system) / 1000;
/** The arguments are a seed, "cost" and a size. A loop in Bun ends early once it has taken long enough. */
export async function measure(loops) {
  let [seed, , size] = process.argv.slice(2).map(Number);
  reseed(seed, 0);
  let work;
  if (seed % 3) {
    const [make, readers] = below(4) ? [text, OF_TEXT] : [json, OF_JSON];
    const name = pick(Object.keys(readers));
    described.push(make.name + " " + name);
    work = readers[name].bind(null, make(size));
  } else {
    const [n, piece] = [below(loops.length), pick(["a", "ab\n", "some words, ", "漢字\n", "x".repeat(300) + "\n"])];
    const first = pick(["", "", "start\n".repeat(3000), "€\n".repeat(3e5), "long line ".repeat(1e5)]);
    const goesOn = n =>
      n < size && (n % 64 || !process.env.IS_REFERENCE || milliseconds() - start < 150 || ((size = n), false));
    described.push("loop " + n, `${piece.length} and ${first.length} characters`);
    work = () => loops[n](goesOn, piece, first);
  }
  const start = milliseconds();
  const result = await (async () => work())().catch(error => error);
  const [time, peak] = [
    milliseconds() - start,
    /VmHWM:\s*(\d+)/.exec(fs.readFileSync("/proc/self/status", "latin1"))[1] >> 10,
  ];
  // Stacks differ in size, and Bun gives up on a match that has too many choices left.
  const hash =
    result instanceof RangeError || described.some(x => x instanceof RegExp && /\)[*+]/.test(x.source) && size > 3e5)
      ? "too much"
      : digest(result);
  console.log(JSON.stringify({ described: described.map(String), size, time, peak, hash }));
}
