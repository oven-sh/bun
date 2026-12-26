// Random data, at the lengths where the runtime changes its ways and with the contents that it treats specially.

let state = 0;
export const reseed = (a, b) => void (state = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b));
export function below(limit) {
  let x = (state = (state + 0x6d2b79f5) | 0);
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) % limit;
}
export const pick = list => list[below(list.length)];
export const times = (count, make) => Array.from({ length: count }, (_, n) => make(n));

/** Each run favors a few alphabets, and has its own greatest length. */
export const taste = { most: 0, alphabets: [], isTraining: false };

/** Thresholds and sizes of cells are small multiples of powers of two, in characters or in bytes, with a header or without. */
export function length(most = taste.most) {
  const bits = 32 - Math.clz32(most);
  const power = 2 ** (below(3) ? Math.max(bits - 1 - below(5), 0) : below(bits + 1));
  if (!below(4)) return below(Math.min(2 * power, most) + 1);
  const edge = below(12) ? (power * pick([4, 4, 4, 5, 6, 6, 7])) >> 2 : 1000 * (1 + below(4));
  const n = Math.floor(edge / pick([1, 1, 1, 1, 1, 3, 6])) - pick([0, 0, 0, 0, 8, 16, below(80)]) + below(5) - 2;
  return Math.max(n, 0) % (most + 1);
}
export const position = size =>
  below(4) ? (below(3) ? length(size) : size - length(size)) : pick([0, 1, size, size - 1, size + 1, -length(size)]);

const WORDS = [..."abcdeABz019_", " ", " ", "the ", "ab", "aaaa", ".", ","];
const ESCAPED = ['"', "\\", "\n", "\t", "\r\n", "\b", "\f", "\0", "\x1f", "\x7f", "/", "\\n", "\\u0041", '\\"', "\\\\"];
const LATIN = [..."éÀßÿµ×÷\x80\x85\xa0\xad"];
const WIDE = [..."あ漢€ΣσİıſK─—“\u0100\u0122\u015c\u2200\u5c22\u0a00\u07ff\u0800\u0301\u2028\u3000\ufeff\ufffd\uffff"];
const PAIRS = ["😀", "\u{10000}", "\u{10ffff}", "𐐀", "𐐨", "👩\u200d👧", "🇯🇵"];
const HALVES = ["\ud800", "\udbff", "\udc00", "\udfff", "\ud83d", "\ude00"];
const SPECIAL = [...ESCAPED, ...LATIN, ...WIDE, ...PAIRS, ...HALVES, "$&", "%", "A", "z"];
export const ALPHABETS = [
  ...[WORDS, ["a"], [..."ab"], ESCAPED, ["\0"], ['"'], ["\\"], LATIN, WIDE, ["漢"], PAIRS, ["😀"], HALVES, SPECIAL],
  ...[ESCAPED, LATIN, WIDE, PAIRS, HALVES, ["\n"]].flatMap(more => [
    [...WORDS, ...more],
    [...more, ...more.map(() => "some longer run of plain words, "), "\n"],
  ]),
  [..." \t\n\r\v\xa0", "x"],
  [..." \n\u3000\ufeff\u2028"],
  [..."0123456789"],
  [..."0123456789abcdefABCDEF"],
  [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"],
  ["/", "/", "/a", "/src", "/.", "/..", ".", ".js", "b", "name", "é"],
  ["/", "/a", "/some-longer-name", "/b.c", "/漢"],
  ["/", "a", ".", "-", ":", "80", "?", "#", "@", "%2e", "%C3%A9", "=", "&", "b.c", "1", "xn--"],
  [...WORDS, "\x1b[1m", "\x1b[0m", "\x1b[38;5;9m", "\x1b]8;;a\x07", "\x1b", "漢", "\n"],
  ["$&", "$1", "$2", "$$", "$", "$<a>", "$01", "x", "é"],
];

/** What the collector might take for an address or for a header, or cold.h for its mark. */
function lookalike() {
  if (below(3))
    return (
      (pick([0x4d200000, 0x4d600000, 0x6d200000, 0x7ff00000, 0x30000000, 0x50000000]) + 4 * below(4 << below(21))) | 0
    );
  return pick([0, 0, 0, 8, 8, below(40), 0x80000008, 0x10008, 0xfd9cb51f, 0x7ff80000, -1]) | 0;
}
function tiled(array, fill) {
  let done = Math.min(array.length, below(8) ? 1 + below(3000) : 40000);
  for (fill(done); done < array.length; done *= 2) array.copyWithin(done, 0, done);
  return array;
}
function rawBytes(size) {
  const [words, isNoise] = [new Int32Array((size + 3) >> 2), below(2)];
  tiled(words, count => {
    for (let n = 0; n < count; n++) words[n] = isNoise ? below(2 ** 32) : n & 1 && below(2) ? 0 : lookalike();
  });
  return Buffer.from(Buffer.from(words.buffer, 0, size));
}

const inverse = x => times(5, () => 0).reduce(y => Math.imul(y, 2 - Math.imul(x, y)), x);
/** Four of its bytes are changed so that "str_rehash" gives one of two numbers, of which one is zero. */
export function colliding(size, seed = below(3)) {
  const bytes = Buffer.alloc((size + 7) & -8).fill(pick(["a", "the é"]), 0, size);
  const word = at => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
  [bytes[0], bytes[1]] = [seed, seed >> 8];
  let [hash, at] = [size, 0];
  for (; ; at += 8) {
    const high = Math.imul(word(at + 4), 0xc2b2ae35);
    hash = (hash ^ (hash >>> 15)) + ((high << 13) | (high >>> 19));
    if (at + 8 >= size) break;
    hash = Math.imul(hash + Math.imul(word(at), 0x85ebca6b), 0x9e3779b1);
  }
  bytes.writeInt32LE(Math.imul((seed & 1) - hash, inverse(0x85ebca6b)), at);
  return bytes.toString("latin1", 0, size);
}

export function flatText(size) {
  if (size > 8 && !below(30)) return colliding(size | 4);
  if (!below(16)) return below(2) ? rawBytes(size).toString("latin1") : rawBytes(2 * size).toString("utf16le");
  const [units, alphabet] = [new Uint16Array(size), pick(below(4) ? taste.alphabets : ALPHABETS)];
  const write = (at, s) => {
    for (let n = 0; n < s.length && at + n < size; n++) units[at + n] = s.charCodeAt(n);
    return at + s.length;
  };
  tiled(units, count => {
    for (let at = 0; at < count;) at = write(at, pick(alphabet));
  });
  const specials = pick([ESCAPED, LATIN, PAIRS, SPECIAL]);
  for (let n = pick([0, 0, 1, 1, 2, 9]); n--;) write(Math.max(position(size), 0), pick(specials));
  // Across every edge of a block.
  if (!below(8))
    for (let step = pick([16, 500, 512]), at = step - 1, s = pick(specials); at < size; at += step) write(at, s);
  const s = Buffer.from(units.buffer).toString("utf16le");
  return alphabet === HALVES || below(2) ? s : s.toWellFormed();
}
/** The same characters in another representation. */
export function disguised(s) {
  const at = Math.max(position(s.length), 0);
  switch (below(8)) {
    case 0:
    case 1: {
      // A routine that looks past an end finds something that matters.
      const [left, right] = times(2, () =>
        pick([pick(SPECIAL), "7", s.slice(-3), s.slice(0, 9)]).repeat(1 + below(20)),
      );
      return [left, s, right].join("").slice(left.length, left.length + s.length);
    }
    case 2:
      return disguised(s.slice(0, at)) + disguised(s.slice(at));
    case 3: {
      let made = "";
      for (let n = 0, step = 1 + (s.length >> below(8)); n < s.length; n += step) made += s.slice(n, n + step);
      return made;
    }
    case 4: {
      let made = "";
      for (let n = s.length, step = 1 + (n >> below(8)); n > 0; n -= step) made = s.substring(n - step, n) + made;
      return made;
    }
    case 5:
      return (s + pick(SPECIAL)).slice(0, s.length);
  }
  return s;
}
export const text = (most = taste.most) => disguised(flatText(length(most)));
/** One character differs, as between the texts that a cache must tell apart. */
export function altered(s) {
  const at = below(2) ? below(s.length + 1) : Math.max(position(s.length), 0);
  return s.slice(0, at) + pick(below(2) ? SPECIAL : ["a", "b", "1", ""]) + s.slice(at + pick([1, 1, 1, 0]));
}

const KEYS = 'a b c id type text length 0 1 7 -0 01 4294967294 4294967295 1e3 stack é 漢 a"b a\\b'.split(" ");
export const key = () =>
  below(4)
    ? pick(KEYS)
    : below(2)
      ? "key".repeat(below(12)) + below(30)
      : below(2)
        ? altered(pick(KEYS))
        : below(2)
          ? text(300)
          : colliding(pick([12, 16, 300]));

const BAD_BYTES = "80 bf c0af c2 e080af e282 eda080 edb080 efbbbf efbfbd f08f f09f98 f4908080 f8 ff c3a9 c480 00".split(
  " ",
);
export function bytes(most = taste.most) {
  const made = below(3) ? Buffer.from(below(4) ? text(most) : jsonLines()) : rawBytes(length(most));
  for (let n = pick([0, 0, 1, 5]); n-- && made.length;)
    made.write(pick(BAD_BYTES), Math.abs(position(made.length)) % made.length, "hex");
  return below(3) ? made : made.subarray(below(20), made.length - below(3));
}

const NUMBERS =
  "0 -0 1 -1 0.5 1e21 1e-7 2147483647 2147483648 -2147483649 9007199254740993 5e-324 1e400 1E+2 0.1e1".split(" ");
const digits = () => times(1 + below(pick([3, 10, 22])), () => below(10)).join("");
function numberText() {
  if (below(3)) return below(2) ? pick(NUMBERS) : `${below(1000)}`;
  if (below(2))
    return `${pick(["", "-"])}${1 + below(9)}${digits()}${pick(["", "." + digits()])}${pick(["", "", "e-" + below(40)])}`;
  const x = new Float64Array(Int32Array.of(lookalike(), lookalike()).buffer)[0];
  return Number.isFinite(x) ? `${x}` : "0";
}
export const number = () => +numberText();

/** A tree with about so many nodes. */
export function tree(size, string) {
  if (size <= 1) return below(2) ? string() : below(2) ? number() : pick([null, true, false, undefined, "", [], {}]);
  const count = 1 + below(below(2) ? size : Math.min(size, 5));
  const child = () => tree(Math.floor((size - 1) / count), string);
  if (below(2)) return times(count, below(6) ? child : number);
  return Object.fromEntries(times(count, () => [key(), child()]));
}

const recent = [""];
function quoted(s) {
  const escape = c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0");
  const plain = JSON.stringify(s);
  if (below(3) || s.length > 20000) return plain;
  return below(2)
    ? plain.replace(pick([/[^\0-\x7f]/g, /[\u0100-\uffff]/g, /[Az ]/g]), escape)
    : plain.replaceAll("/", "\\/");
}
/** It has what JSON.stringify would not write, and texts and keys that it has had before. */
export function jsonText(size = pick([1, 1, 4, 12, 60])) {
  const [space, most] = [pick(["", "", "", "", " ", "\r\t ", "\n", "\n\n  "]), Math.ceil(taste.most / size)];
  function string() {
    const s = below(3) ? text(below(3) ? Math.min(most, 70) : most) : pick(recent).slice(0, most);
    return quoted((recent[below(Math.min(recent.length + 1, 6))] = below(3) ? s : altered(s)));
  }
  function value(size) {
    if (size <= 1) return below(3) ? string() : below(3) ? numberText() : pick(["null", "true", "false", "[]", "{}"]);
    const count = 1 + below(below(2) ? size : Math.min(size, 5));
    const child = () => space + value(Math.floor((size - 1) / count)) + space;
    if (below(2))
      return `[${
        below(20)
          ? times(count, child)
          : times(length(most >> 3), () => pick(NUMBERS))
              .concat(times(9, numberText))
              .reverse()
      }]`;
    const name = n => (below(4) ? (KEYS[n] ?? "k" + n) : below(20) ? key() : "__proto__");
    return `{${times(count, n => space + quoted(name(n)) + space + ":" + child())}}`;
  }
  const depth = below(40) ? 0 : pick([30, 250, 260]);
  const made = '[{"a":'.repeat(depth) + value(size) + "}]".repeat(depth);
  return below(6) ? made : below(2) ? altered(made) : made.slice(0, position(made.length));
}
/** JSON of strings to which hash_of_samples gives one hash: one is longer, wider, or differs where that does not look. */
export function twins() {
  const size = pick([24 + below(6), 60 + below(99)]);
  const more = size < 60 ? size : 8 + below(9);
  const short = "a".repeat(size - 8) + String.fromCharCode(97 + more) + "aaaaaaa";
  const long = Buffer.from(short + "a".repeat(more)).toString(size < 60 ? "utf16le" : "latin1");
  return times(
    6,
    () =>
      `[${quoted(pick([short, short, long, long, short.slice(0, 9) + pick(["b", "š"]) + short.slice(10)]))}${pick(["", "", ',"€"'])}]`,
  );
}
export const manyKeys = () =>
  `{${times(pick([60, 92, 124, 252]) + below(9), n => `"k${below(200) ? n : below(n + 1)}":${n}`)}}`;
/** With BUN_STATIC_PACK_ALL, these have fields of a byte and of half a word. */
export const row = (name, n) => ({
  isOdd: !!(n & 1),
  name,
  n: n | 0,
  none: n & 2 ? null : undefined,
  inner: { part: n / 4, name },
});
export const jsonLines = () =>
  times(1 + below(4), () => jsonText()).join(pick(["\n", "\n", "\r\n", "\n\n"])) + pick(["", "\n"]);

/** The methods of Date go by the system's rules, which may be newer than Bun's. These have not changed for years. */
export const SETTLED_ZONES =
  "UTC Asia/Tokyo America/Los_Angeles Europe/London Asia/Kathmandu America/St_Johns Australia/Lord_Howe Pacific/Kiritimati".split(
    " ",
  );
export const hasSettledZone = () => SETTLED_ZONES.includes(process.env.TZ);
export const time = () =>
  pick([0, 0, 946e9, 17e11, 17e11, 17e11, 399e10, -3e12]) +
  36e5 * (below(2 ** below(20)) - 9) +
  pick([0, -1, below(36e5)]);
export function dateOptions() {
  const some = (names, ...values) => (below(2) ? names.map(name => [name, pick(values)]) : []);
  const [day, clock] = [["year", "month", "day"], ["hour", "minute", "second"].slice(0, 2 + below(2))];
  const zones = some(["timeZone"], "UTC", "Asia/Kolkata", "America/St_Johns");
  return Object.fromEntries([
    ...some(day, "numeric", "numeric", "numeric", "2-digit"),
    ...some(clock, "numeric", "2-digit"),
    ...pick([some(["hour12"], true, false), some(["hourCycle"], "h11", "h12", "h23", "h24")]),
    ...zones,
  ]);
}
const several = (most, list, between = "") => times(below(most + 1), () => pick(list.split(" "))).join(between);
export function address() {
  if (below(2))
    return (
      pick(["http://a.b", "HTTP://A.b", "https://é.b:443", ""]) + pick(["", "/a/../b?c#d", "/" + "long".repeat(50)])
    );
  const host = below(2)
    ? several(3, "a b-c com a1 1a xn--a xn--bcher-kva A 0x1 7 ", ".")
    : times(pick([4, 4, 4, 3, 5]), () => pick([0, 1, 9, 127, 255, 256, "01", "010"])).join(".");
  const made =
    pick(["http://", "https://", "https://", "ws://"]) +
    host +
    several(1, ":80 :443 :0 :080 :8080 :65535 :65536 : :4294967376 :1a") +
    several(7, "/ / / /a . .. %2e %2E %41 % ? # b=c ' \\ ^ |");
  return disguised(below(4) ? made : altered(made));
}
const word = () => pick(["0".repeat(8), "f".repeat(8), "80000000", "00000001", below(2 ** 32).toString(16)]);
export const bigint = () => pick([1n, -1n]) * BigInt("0x0" + times(length(pick([3, 9, 300])), word).join(""));
export class Pair {
  constructor(first, second) {
    ((this.first = first), (this.second = second));
  }
}
export const numeral = () => disguised(several(4, "0 0 1 9 x X 0x f e . - + \n 00 123456789 Infinity _ n"));
/** Little but one character. */
export function sparse(s) {
  const filler = pick([..."--x7 ÿ─\u0161\u6100"]);
  return disguised(
    times(
      1 + below(5),
      () => filler.repeat(length(2500)) + pick([s, s, "", ..."ab the €A é漢 a€".split(" ")]) + flatText(below(4)),
    ).join(""),
  );
}
/** A text, and a part that almost matches everywhere. */
export function nearMiss() {
  const [unit, size] = [pick(["a", "ab", "aab", "€", "a€", "\u6161"]), 2 + length(300)];
  const [part, other] = times(
    2,
    () => unit.repeat(size) + pick(["b", "\u0162", "\u6261", ""]) + unit.repeat(size >> below(3)),
  );
  return [times(1 + below(3), () => unit.repeat(length(9000))).join(pick([part, other])), part].map(disguised);
}
export const pathText = () =>
  disguised(
    times(below(pick([4, 9, 9, 200, 900])), () =>
      pick(["/", "/", "/", ".", "..", "/..", "/.", "a", "b.c", "é", "n".repeat(below(20))]),
    ).join(""),
  );
/** One that the profile has, or one that looks like it. */
export function familiarPattern() {
  const [long, isOther] = [below(4) ? "" : "zzzzzzzzy|".repeat(pick([500, 900, 1300])), !taste.isTraining && below(2)];
  const short = pick(["(a)b\\d", "[a-z]+7", "é\\S"]).replace(isOther && below(2) ? /[a7S]/ : "!", "B");
  return [
    disguised(long + short + "|" + long + "z!"),
    pick(isOther && below(2) ? ["i", "gi", "y", "u"] : ["", "g", "ms"]),
  ];
}

/** A pattern that takes no more than a few passes over a short text. */
export function patternText(depth = 2, mayLoop = true) {
  const ATOMS = String.raw`a b A ab the z 1 _ é ß 漢 😀 " \\ \/ \n \x00 \x20 . . \d \D \w \w \W \s \S [ab] [^a] [a-z] [^\n] [^"\\] [^] [\0-\x1f] [\x80-\xff] [^\0-\x7f] [\u0100-\ud7ff] [\w.-] [a€] [é-€漢] € ÿ`;
  let loops = 0;
  function term(depth, mayLoop) {
    if (!below(7)) return pick(["^", "$", "\\b", "\\B"]);
    const count =
      !below(2) && mayLoop && loops++ < 2
        ? pick(["*", "+", "+", "{2,}", "{0,17}", "{3}", "{15,33}"]) + pick(["", "", "?"])
        : "";
    if (!depth || below(3)) return pick(ATOMS.split(" ")) + (count || pick(["", "", "", "?"]));
    if (count) return `${pick(["(", "(?:"])}${times(1 + below(2), () => pick(ATOMS.split(" "))).join("")})${count}`;
    const open = pick(["(", "(", "(", "(?:", "(?=", "(?!", "(?<=", "(?<!"]);
    return `${open}${choice(depth - 1, mayLoop)})${open === "(" ? pick(["", "", "?", "(?:\\1)"]) : ""}`;
  }
  const choice = (depth, mayLoop) =>
    times(pick([1, 1, 1, 2, 3]), () => times(1 + below(3), () => term(depth, mayLoop)).join("")).join("|");
  return choice(depth, mayLoop);
}
