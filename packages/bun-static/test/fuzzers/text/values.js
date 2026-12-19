// Random values. The generator makes its literals with these, and the generated programs make their inputs.

let state = 1;
export function seed(a, b) {
  state = Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b);
  latest = "";
  hugeOnes = 0;
}
export function below(n) {
  let x = (state = (state + 0x6d2b79f5) | 0);
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return (((x ^ (x >>> 14)) >>> 1) % n) | 0;
}
export const rarely = n => below(n) === 0;
export const pick = list => list[below(list.length)];
/** One of the words between the bars. */
export const word = words => pick(words.split("|")) ?? "";
const unit = text => text.charAt(below(text.length));
function times(count, make) {
  let out = "";
  while (count-- > 0) out += make();
  return out;
}

// Strings

const EDGES = [8, 16, 24, 32, 48, 64, 96, 128, 256, 512];
/** So many of the next sizes may be huge. */
let hugeOnes = 0;
export const allowHuge = count => void (hugeOnes = count);
/** Of what a parser of URLs treats specially. */
export const tangled = () =>
  times(below(7), () =>
    rarely(9)
      ? "C|"
      : word("/|/|//|\\|.|..|%2e|:|@|?|#| |\t|a|1|C:|localhost|x|n--|xn--|%78|\uff58|\xad|\xe9|\u3002|-|%|[::1]|0x"),
  );
let lastLetter = 97;
/** From the blocks that have cases. */
export function cased() {
  const at = 2 * below(10);
  const blocks = [
    0xb5, 0x100, 0x100, 0x180, 0x180, 0x2a0, 0x340, 0x590, 0x10a0, 0x1100, 0x1c80, 0x1cc0, 0x1e90, 0x2000, 0x2120,
    0x2185, 0xa640, 0xac00, 0x10400, 0x105c0,
  ];
  return String.fromCodePoint((lastLetter = blocks[at] + below(blocks[at + 1] - blocks[at])));
}
export function alike() {
  const c = String.fromCodePoint(lastLetter);
  return rarely(3) ? c.toUpperCase() : rarely(2) ? c.toLowerCase() : c.toUpperCase().toLowerCase();
}
export function size() {
  if (hugeOnes > 0) return (hugeOnes--, (8192 << below(7)) + (rarely(2) ? below(9000) : 4 - below(40)));
  if (rarely(150)) return (1024 << below(6)) - below(40) + 4;
  return rarely(4) ? (pick(EDGES) | 0) + below(5) - 2 : rarely(5) ? below(80) : below(8);
}
const SPACES = " \t\n\r\v\f\xa0\u1680\u2000\u200a\u200b\u2028\u2029\u202f\u205f\u3000\ufeff\x85\u180e";
const CASED =
  "\xb5\xdf\xff\xe9\xc9\u0130\u0131\u0149\u017f\u0178\u01c4\u01c5\u01c6\u0345\u0390\u03a3\u03c2\u03c3\u1e9e\u1f80\u1f88\u2126\u212a\u212b\u24b6\ufb03\u10d0\u1c90\u13a0kKsSiI";
export function character(kind) {
  switch (kind) {
    case 0:
      return unit("ab");
    case 1:
      return unit("abcABZz019_- ,./\n@[`{");
    case 2:
      return String.fromCharCode(32 + below(95));
    case 3:
      return String.fromCharCode(below(128));
    case 4:
      return String.fromCharCode(below(256));
    case 5:
      return unit('a"\\\n\t\0\x1f\x7f/\b\v%$&+=');
    case 6:
      return unit(SPACES);
    case 7:
      return unit(CASED);
    case 8:
      return unit("a\u0161\u6161\u0100\u3042\u6f22\uffff\ufffd\u0122\u015c\u010a\u07ff\u0800\u0130\u0131");
    case 9:
      return unit("\ud83d\ude00\ud800\udbff\udc00\udfffa");
    case 10:
      return word(
        "\u{1f600}|\u{10400}|\u{10428}|\u{1f468}|\u200d|\ufe0f|\u{1f1ef}|\u{1f1f5}|\u{1f3fb}|\u0301|\u0323|\u1100|\u1161|\u11a8|\uac00|\r\n|\u20e3|#|\u2764|\u094d|\u0915|\u0600|e|\u{10ffff}",
      );
    case 11:
      return String.fromCharCode(below(rarely(2) ? 0x3000 : 0x10000));
    default:
      return String.fromCodePoint(below(0x20000));
  }
}
/** The same characters, stored another way: as a view, in UTF-16, or with room behind them. */
export function stored(s) {
  switch (below(12)) {
    case 0:
      return ("ab" + s + "ab0").slice(2, -3);
    case 1:
      return ("\u3042" + s + "\udc00").slice(1, -1);
    case 2:
      return ("\ud83d" + s + s).substring(1, s.length + 1);
    case 3:
      return [s.slice(0, 3), s.slice(3)].join("");
    default:
      return s;
  }
}
/** Positions and needles are chosen to suit this. */
let latest = "";
const kept = s => (latest = stored(s));
export function text() {
  const usual = below(rarely(2) ? 3 : 13),
    other = below(13),
    odds = 2 << below(9);
  return kept(times(size(), () => character(rarely(odds) ? other : usual)));
}
export const short = () => times(below(4), () => character(below(rarely(2) ? 2 : 13)));
export function needle() {
  if (rarely(5)) return short();
  const length = rarely(3) ? size() : below(4);
  const from = rarely(4) ? 0 : rarely(4) ? Math.max(latest.length - length, 0) : below(latest.length + 1);
  return stored(mutated(rarely(8) ? latest : latest.slice(from, from + length), 4, "ab\u0161"));
}
export function mutated(s, odds, alphabet) {
  for (let goes = rarely(odds); goes; goes = rarely(3)) {
    const at = below(s.length + 1),
      from = below(s.length + 1);
    const added = rarely(3)
      ? ""
      : rarely(6)
        ? character(below(13))
        : rarely(5)
          ? s.slice(from, from + below(6))
          : unit(alphabet);
    s = s.slice(0, at) + added + (rarely(12) ? "" : s.slice(at + below(2)));
  }
  return s;
}
export const index = () =>
  (rarely(3) ? latest.length + below(5) - 3 : rarely(4) ? -below(latest.length + 3) : below(latest.length + 1)) | 0;

// Numbers

const bits = new DataView(new ArrayBuffer(8));
export const int32 = () =>
  (rarely(4) ? (1 << below(32)) + below(3) - 1 : ((below(65536) << 16) | below(65536)) >> below(32)) | 0;
export function number() {
  const sign = rarely(3) ? -1 : 1;
  switch (below(9)) {
    case 0:
      return (
        sign * pick([0, NaN, Infinity, 0.5, 1.5, 2.5, 1e21, 1e-7, 1e-6, 5e-324, 1.7976931348623157e308, 1.005, 0.1])
      );
    case 1:
      return (
        sign *
        (pick([536870912, 2147483648, 4294967296, 9007199254740992, 18446744073709552000, 9223372036854775808]) +
          below(5) -
          2)
      );
    case 2:
      return int32();
    case 3:
      return (sign * below(100000)) / pick([2, 8, 10, 100, 1000, 1e6, 1e9]);
    case 4:
      return sign * below(1e9) * below(1e9);
    case 5:
      return sign * below(40);
    default:
      bits.setUint16(0, rarely(2) ? below(0x7ff0) : 0x3e00 + below(0x700));
      for (let at = 2; at < 8; at += 2) bits.setUint16(at, below(65536));
      return sign * bits.getFloat64(0);
  }
}
/** Any primitive that converts to a number. */
export function odd() {
  switch (below(8)) {
    case 0:
      return undefined;
    case 1:
      return null;
    case 2:
      return rarely(2);
    case 3:
      return word("|1|2|-1|x| 3 |0x10|1e1|1.9|Infinity");
    case 4:
      return index() + 0.5;
    case 5:
      return index();
    default:
      return number();
  }
}
const digits = alphabet =>
  times(1 + below(hugeOnes ? size() >> 2 : rarely(3) ? (rarely(10) ? 400 : 30) : 5), () => unit(alphabet));
const decimal = () => digits(word("0123456789|0123456789|09|0|0000000001|59"));
export function numeral() {
  const body = rarely(4)
    ? rarely(2)
      ? word("0x|0X|") + digits(word("0123456789abcdefABCDEF|0000018|f"))
      : rarely(2)
        ? word("0b|0B|") + digits("01") + digits("0001")
        : word("0o|0O|0") + digits("01234567")
    : rarely(8)
      ? word("Infinity|infinity|NaN|.|e5|1_0|1n|zz|Inf|" + number())
      : (rarely(9) ? "" : decimal()) +
        (rarely(3) ? "." + (rarely(9) ? "" : decimal()) : "") +
        (rarely(4) ? word("e|E|e+|e-") + below(rarely(3) ? 400 : 25) : "");
  const space = () => (rarely(8) ? character(6) : "");
  return kept(mutated(space() + word("||||-|-|+") + body + space(), 6, "0.e-+x\0 z"));
}
export function bigint() {
  const limbs = hugeOnes ? size() >> 5 : rarely(30) ? below(rarely(6) ? 400 : 70) : below(6);
  const limb = () =>
    word("00000000|ffffffff|80000000|7fffffff|00000001|fffffffe|||") || times(8, () => unit("0123456789abcdef"));
  const x = rarely(4)
    ? BigInt(below(12))
    : rarely(4)
      ? (1n << BigInt(pick([31, 32, 53, 54, 62, 63, 64, 128, 1023, 1024]))) + BigInt(below(5) - 2)
      : BigInt("0x" + below(3) + times(limbs, limb));
  return rarely(3) ? -x : x;
}

// Formats

const blank = () => (rarely(8) ? word(" |\n|\t|\r\n|  ") : "");
function jsonString() {
  const kind = below(13),
    odds = 2 << below(5);
  const escape = () => "\\" + word('n|t|r|b|f|/|\\|"|u0000|u00e9|u0041|u3042|ud83d|uDE00|uFFFF');
  return (
    '"' +
    times(size(), () => {
      const c = character(kind);
      return rarely(odds) || c < " " || c === '"' || c === "\\" ? escape() : c;
    }) +
    '"'
  );
}
function jsonValue(depth) {
  const kind = below(depth ? 9 : 4);
  if (kind === 0) return word("true|false|null|0|-0|[]|{}|1e999|-0.0");
  if (kind === 1)
    return (
      word("|-") +
      (1 + below(9)) +
      (rarely(2) ? decimal() : "") +
      (rarely(3) ? "." + decimal() : "") +
      (rarely(5) ? word("e|E-|e+") + below(330) : "")
    );
  if (kind < 4) return jsonString();
  const key = () =>
    rarely(4)
      ? jsonString()
      : '"' +
        (rarely(4)
          ? word("k|") + below(300)
          : word(
              "a|b|c|\\u0061||0|1|2|01|-1|1.5|4294967294|4294967295|2147483648|length|__proto__|toJSON|constructor|valueOf|index|\u3042",
            )) +
        '"';
  const isLong = hugeOnes > 0 || rarely(25);
  const items = times(
    below(hugeOnes ? size() >> 4 : isLong ? 200 : 5),
    () =>
      "," + blank() + (kind < 6 ? "" : key() + blank() + ":" + blank()) + jsonValue(isLong ? 0 : depth - 1) + blank(),
  ).slice(1);
  return kind < 6 ? "[" + items + "]" : "{" + items + "}";
}
export function json() {
  const depth = rarely(100) ? 490 + below(20) : 0;
  return kept(blank() + "[".repeat(depth) + jsonValue(below(4)) + "]".repeat(depth) + blank());
}
export const badJson = () => mutated(json(), 1, "{}[],:\"\\0-.eu '\n");

const two = limit => (n => (n < 10 && !rarely(20) ? "0" + n : "" + n))(below(limit));
export function time() {
  if (rarely(10))
    return rarely(2)
      ? number()
      : pick([8.64e15, -8.64e15, 0, -62167219200000, 253402300800000, 2147483647000]) +
          (below(5) - 2) * pick([1, 3600e3, 864e5]);
  if (rarely(6)) return (below(2e8) - 1e8) * below(864e5);
  // Around the days on which clocks change.
  const year = rarely(4) ? 1800 + below(700) : 1970 + below(70);
  return rarely(2)
    ? Date.UTC(year, pick([2, 3, 9, 10]), below(32), below(24), 30 * below(2)) - below(2)
    : Date.UTC(year, 0, below(366)) + below(864e5);
}
export const field = () =>
  rarely(12) ? number() : rarely(8) ? 1900 + below(200) : rarely(5) ? below(200) - 70 : below(13);
export function dateText() {
  const year = rarely(6)
    ? word("+275760|-271821|-000000|+002020|0000|0049|99|49|50|10000|-000001")
    : "" + (1880 + below(200));
  const clock = two(26) + ":" + two(61) + (rarely(4) ? "" : ":" + two(62) + (rarely(2) ? "." + decimal() : ""));
  const zone = rarely(2)
    ? word("|Z|Z|z| GMT| UTC| PST| EDT| AM| pm| (x)")
    : word("+|-| +| GMT-| GMT+") + two(25) + word(":|:|") + two(61);
  const month = word("Jan|feb|March|APR|Sept|Oct|Nov|December");
  switch (below(7)) {
    case 0:
      return mutated(
        word("|Mon |Tue, ") +
          (rarely(2) ? month + " " + two(33) + word(", | ") : two(33) + " " + month + " ") +
          year +
          (rarely(3) ? "" : " " + clock + zone),
        4,
        " ,-:()0",
      );
    case 1:
      return mutated(
        (rarely(2) ? two(14) + "/" + two(33) + "/" + year : year + "/" + two(14) + "/" + two(33)) +
          (rarely(2) ? "" : " " + clock + zone),
        4,
        " /-:0",
      );
    default:
      return kept(
        mutated(
          year +
            (rarely(9) ? "" : "-" + two(14) + (rarely(9) ? "" : "-" + two(33))) +
            (rarely(4) ? "" : word("T|T|T| |t") + clock + zone),
          5,
          "-:T.Z0+ ",
        ),
      );
  }
}

const UTF8 = "41|00|7f|20|c2a0|c3bf|c480|dfbf|e0a080|e38182|efbbbf|efbfbd|ed9fbf|f09f9880|f48fbfbf|2f|23|25|2b";
const NOT_UTF8 = "80|bf|c0|c1bf|c3|e080|e381|eda080|edb080|f0|f09f|f09f98|f08f|f490|f5|ff|fffe|feff|3dd8|00de";
export function hexOfText() {
  const odds = 2 << below(8),
    plain = 1 + below(12);
  return times(size(), () => (rarely(odds) ? word(NOT_UTF8) : rarely(plain) ? word(UTF8) : "6" + below(4)));
}
export function bytes() {
  const hex = rarely(3) ? times(2 * size(), () => unit("0123456789abcdef08f")) : hexOfText(),
    skip = rarely(3) ? below(9) : 0;
  const all = new Uint8Array(hex.length / 2 + 2 * skip).fill(0x80),
    out = skip ? all.subarray(skip, -skip) : all;
  for (let n = 0; n < out.length; n++) out[n] = parseInt(hex.slice(2 * n, 2 * n + 2), 16);
  latest = "abc".repeat(out.length).slice(0, out.length);
  return out;
}
export function escaped() {
  const percent = hex => {
    let out = "";
    for (let n = 0; n < hex.length; n += 2) out += "%" + hex.slice(n, n + 2);
    return rarely(2) ? out.toUpperCase() : out;
  };
  if (hugeOnes) return kept(times(size() >> 2, () => percent(word(UTF8)) + word("|a|&|=|/")));
  return kept(
    mutated(
      times(below(6), () =>
        rarely(3) ? short() : rarely(14) ? word("%u3042|%u00|%|%4|+") : percent(word(rarely(12) ? NOT_UTF8 : UTF8)),
      ),
      8,
      "%0g",
    ),
  );
}
export function base64() {
  const alphabet = word("ABCQgwz019+/|ABCQgwz019-_|AQgw"),
    body = times(size(), () => unit(alphabet));
  return kept(mutated(body + (rarely(3) ? "" : "=".repeat(-body.length & 3)), 3, "= \n\t\f-/\u0141*"));
}
export const hex = () =>
  kept(
    mutated(
      times(2 * size(), () => unit("0123456789abcdefABCDEF")),
      3,
      "g \u0141x",
    ),
  );
export const encoding = () =>
  word(
    rarely(12)
      ? "UTF-8|Hex|ucs-2|utf-16le|LATIN1|nope||buffer"
      : "utf8|utf8|utf-8|hex|base64|base64url|latin1|binary|ascii|utf16le|ucs2",
  );

export const query = () =>
  word("||?") +
  times(
    below(5),
    () =>
      (rarely(3) ? escaped() : word("a|b|a b|c|")) +
      word("=|=|=||==") +
      (rarely(2) ? escaped() : word("1|2|x+y|~*'")) +
      word("&|&|&&|;|"),
  );
export function urlPart(kind) {
  switch (kind) {
    case 0:
      return word(
        "http:|https:|https:|file:|ws:|ftp:|HTTP:|foo:|data:|blob:https:|blob:|mailto:|javascript:|git+ssh:|wss",
      );
    case 1:
      return word(
        "a.com|EXAMPLE.org|localhost|127.0.0.1|0x7f.1|1.2.3.256|[::1]|[1:0:0:2::ffff:1.2.3.4]|[::|b\xfccher.de|xn--bcher-kva.de|xn--a|a%2eb|a..b.|\u3042\u3002jp|fa\xdf.de||C:|a b|4294967295",
      );
    case 2:
      return word("80|443|21|8080|0|0080|65535|65536||-1|8x|1e3");
    case 3:
      return times(
        below(5),
        () => word("/|/|/|//|\\|") + (rarely(4) ? escaped() : word("a|b.c|.|..|%2e|%2E.|C:| |^|{}|")),
      );
    case 4:
      return query();
    default:
      return word("|#") + escaped();
  }
}
export const urlPiece = () => mutated(rarely(6) ? urlPart(1) + ":" + urlPart(2) : urlPart(below(6)), 5, ":/?#@ \t\n");
export const relativeUrl = () => urlPart(3) + (rarely(2) ? "?" + query() : "") + (rarely(3) ? "#" + escaped() : "");
export const url = () =>
  kept(
    mutated(
      urlPart(0) +
        word("//|//|//|//|//|/||///|\\\\") +
        (rarely(5) ? word("u@|u:p@|:p@|@|a@b:%@|\xe9:/@") : "") +
        (rarely(2) ? "a.com" : urlPart(1)) +
        (rarely(4) ? ":" + urlPart(2) : "") +
        word("/|/|/|") +
        relativeUrl(),
      6,
      ":/?#@ \t\n|",
    ),
  );
export const ansi = () =>
  kept(
    mutated(
      times(below(12), () =>
        rarely(3)
          ? word(
              "\x1b[31m|\x1b[0m|\x1b[39m|\x1b[1;4m|\x1b[38;2;1;2;3m|\x1b[2K|\x1b]8;;http://a\x07|\x1b]8;;\x1b\\|\x9b1m|\x1b|\x1b(B",
            )
          : rarely(3)
            ? word(" |\n|\t|word |  ")
            : rarely(9)
              ? text()
              : character(below(13)),
      ),
      5,
      "\x1b[;m",
    ),
  );

// Patterns. Each comes with two texts that it is likely to match.

class Piece {
  constructor(source, a, b) {
    this.source = source;
    this.a = a;
    this.b = b;
  }
}
let flags = "",
  groups = 0,
  names = 0,
  loops = 0,
  letters = 0,
  exotic = 0;
const isUnicode = () => flags.includes("u") || flags.includes("v");
function letter() {
  const c = letters > 12 || rarely(2) ? unit("abcabA -1\n") : character(letters),
    point = c.codePointAt(0) | 0,
    one = String.fromCodePoint(point);
  const spelled = code => "\\u" + code.toString(16).padStart(4, "0");
  let source = "^$\\.*+?()[]{}|/".includes(one) ? "\\" + one : one;
  if (point < 32 || point === 45 || point >> 1 === 0x1014 || point >> 11 === 0x1b || rarely(12))
    source =
      isUnicode() && rarely(3)
        ? "\\u{" + point.toString(16) + "}"
        : point > 0xffff
          ? spelled(one.charCodeAt(0)) + spelled(one.charCodeAt(1))
          : point < 256
            ? "\\x" + spelled(point).slice(4)
            : spelled(point);
  return new Piece(source, one, flags.includes("i") ? (rarely(2) ? one.toUpperCase() : one.toLowerCase()) : one);
}
function classEscape() {
  if (isUnicode() && rarely(exotic))
    return new Piece(
      word(
        "\\p{L}|\\P{L}|\\p{Lu}|\\P{Ll}|\\p{N}|\\p{Script=Greek}|\\p{Emoji}|\\p{ASCII}|\\p{Any}|\\P{Any}|\\p{Cs}|\\p{Zl}",
      ),
      character(7),
      character(10),
    );
  const n = below(6);
  return new Piece("\\" + "dwsDWS".charAt(n), "1a a a".charAt(n), character(letters % 13));
}
function characterClass(depth) {
  const out = new Piece("", "a", "b");
  if (flags.includes("v") && depth && rarely(3))
    out.source = characterClass(0).source + word("--|&&|") + (rarely(3) ? "\\q{ab|c|}" : characterClass(0).source);
  else
    for (let n = rarely(20) ? 0 : 1 + below(4); n--;) {
      const item = rarely(4) ? classEscape() : letter(),
        other = letter();
      out.source += rarely(4)
        ? word("a-z|A-Z|0-9|a-c|\\0-\\x7f|\\x80-\\uffff|\\b|\\ud800-\\udbff|\\xc0-\\u017f|Z-a|\\-")
        : rarely(5) && item.a <= other.a
          ? item.source + "-" + other.source
          : item.source;
      ((out.b = out.a), (out.a = item.b));
    }
  return rarely(4)
    ? new Piece("[^" + out.source + "]", "x", character(letters % 13))
    : new Piece("[" + out.source + "]", out.a, out.b);
}
let captured = "";
function term(depth) {
  const before = loops,
    kind = below(depth ? 20 : 14);
  let atom = letter();
  if (kind === 5) for (let n = below(rarely(9) ? 40 : 5); n--;) atom = joined(atom, letter());
  else if (kind === 6) atom = new Piece(".", atom.a, character(letters % 13));
  else if (kind === 7 || kind === 8) atom = classEscape();
  else if (kind === 9 || kind === 10) atom = characterClass(1);
  else if (kind === 11) return new Piece(word("^|$|\\b|\\B"), "", "");
  else if (kind === 12 && groups)
    atom = new Piece(
      names && rarely(2) ? "\\k<n" + below(names) + ">" : "\\" + (1 + below(groups)),
      captured,
      flags.includes("i") ? captured.toUpperCase() : captured,
    );
  else if (kind === 13 && rarely(exotic))
    atom = new Piece(
      word(
        "\\0|\\01|\\8|\\18|\\377|\\400|\\cJ|\\c|\\c1|[\\c1]|[\\c_]|[\\B]|\\k|[\\k]|\\x4|\\u12|{|}|]|a{,2}|\\p|\\-|\\2|[\\1]|[\\w-a]|[--a]|\\p{RGI_Emoji}|\\u{61}",
      ),
      word("\0|\x01|8|\n|\\c|k|{|-|\u{1f600}"),
      "a",
    );
  else if (kind > 13) {
    let open = word("(|(|(|(?:|(?:|(?:|(?<n|(?=|(?!|(?<=|(?<!");
    if (rarely(4 * exotic)) open = word("(?i:|(?-i:|(?s:|(?m-s:");
    if (open === "(" || open === "(?<n") groups++;
    if (open === "(?<n") open += (rarely(exotic) ? 0 : names++) + ">";
    const body = alternatives(depth - 1),
      looks = open.endsWith("=") || open.endsWith("!");
    atom = new Piece(open + body.source + ")", looks ? "" : body.a, open.endsWith("!") ? "" : body.b);
    captured = body.a;
    if (looks && (open.length > 3 || isUnicode() || !rarely(5))) return atom;
  }
  if (!rarely(3)) return atom;
  const least = below(rarely(12) ? (kind < 14 ? 40 : 7) : 4),
    how = word(
      "*|*|+|+|?|?|{" +
        least +
        "}|{" +
        least +
        ",}|{" +
        least +
        "," +
        (least + below(rarely(9) ? (kind < 14 ? 40 : 20) : 4)) +
        "}",
    );
  // A repetition of what can match in several ways takes exponential time.
  if (how !== "?")
    loops += kind > 13 && (loops > before || atom.source.includes("|") || atom.source.includes("?", 2)) ? 10 : 1;
  const count = how === "?" ? 1 : how.length > 1 ? least : 1 + below(rarely(5) ? 40 : 3);
  return new Piece(
    atom.source + how + (rarely(4) ? "?" : ""),
    atom.a.repeat(count),
    atom.b.repeat(how.length > 1 ? least : how === "+" ? 1 : 0),
  );
}
const joined = (x, y) =>
  rarely(2)
    ? new Piece(x.source + y.source, x.a + y.a, x.b + y.b)
    : new Piece(x.source + y.source, x.a + y.b, x.b + y.a);
function alternatives(depth) {
  const count = rarely(30) ? 13 + below(20) : rarely(3) ? 2 + below(2) : 1,
    out = new Piece("", "", "");
  for (let n = 0; n < count; n++) {
    let next = new Piece("", "", "");
    for (let terms = rarely(16) ? 0 : 1 + below(4); terms--;)
      next = joined(next, count > 9 && !rarely(9) ? letter() : term(depth));
    out.source += (n ? "|" : "") + next.source;
    if (rarely(n + 1)) out.a = next.a;
    if (rarely(n + 1)) out.b = next.b;
  }
  return out;
}
/** "room" is the longest text that it matches in good time. */
export function pattern() {
  flags = word("|||||d") + word("|g") + word("||i") + word("|||m") + word("|||s") + word("||||u|u|v") + word("|||||y");
  ((groups = names = loops = 0), (letters = below(20)), (exotic = rarely(4) ? 2 : 40), (captured = ""));
  const { source, a, b } = alternatives(below(4));
  const lead = rarely(6) ? word(".|.|[^b]|\\S|\\w|a|[^]") + word("*|*?|*?|+|+?") : "";
  if (lead) loops++;
  return {
    source: word("|||||^") + lead + source + word("|||||$"),
    flags,
    a: a.slice(0, 300),
    b: b.slice(0, 300),
    room: loops > 19 ? 5 : loops > 9 ? 9 : loops > 4 ? 16 : loops > 2 ? 50 : loops > 1 ? 500 : 4000,
  };
}
export function subject(a, b, room) {
  const kind = below(rarely(2) ? 3 : 13);
  if (hugeOnes && room > 500)
    return kept(
      times(
        size() >> 4,
        () =>
          mutated(rarely(2) ? a : b, 2, a + b).slice(0, 40) + word("\n|\n| |x") + (rarely(9) ? character(kind) : ""),
      ).slice(0, 30000),
    );
  const filler = () =>
    rarely(6)
      ? (rarely(2) ? a.slice(0, -1) + "x" : character(kind)).repeat(below(rarely(2) ? 900 : 40)).slice(0, room / 3)
      : times(rarely(6) ? size() : below(3), () => character(kind));
  return kept(
    times(rarely(3) ? 1 : below(7), () => (rarely(3) ? filler() : mutated(rarely(2) ? a : b, 4, a + b + "\n"))).slice(
      0,
      room,
    ),
  );
}
export const template = () =>
  times(below(4), () => word("$&|$`|$'|$1|$2|$01|$10|$0|$00|$$|$|$<n0>|$<n1>|$<|$<x>|x|\u3042|-"));

// Output

function hashed(s) {
  let hash = 0;
  for (let n = 0; n < s.length; n++) hash = (Math.imul(hash, 31) + s.charCodeAt(n)) | 0;
  return "...(" + s.length + " " + hash + ")";
}
export function quote(s, most) {
  let out = '"';
  for (let n = 0; n < s.length && n < most; n++) {
    const c = s.charCodeAt(n);
    out += c < 32 || c > 126 ? "\\u" + (c + 65536).toString(16).slice(1) : c === 34 || c === 92 ? "\\" + s[n] : s[n];
  }
  return out + '"' + (s.length > most ? hashed(s) : "");
}
export function show(x) {
  if (typeof x === "string") return quote(x, 160);
  if (typeof x === "bigint") return quote(x.toString(16)) + "n";
  if (typeof x === "function" || typeof x === "symbol") return typeof x;
  if (typeof x !== "object" || x === null) return x === 0 && 1 / x < 0 ? "-0" : "" + x;
  let out = "";
  for (let n = 0; n < x.length; n++) out += (n ? "," : "") + show(x[n]);
  return "[" + (out.length > 600 ? out.slice(0, 600) + hashed(out) : out) + "]";
}
let inputs = "";
export const note = shown => void (inputs += shown + " ");
/** The arguments are the first case, the seed and the number of rounds. Prints a line for each round of a case, and its time. */
export function run(cases) {
  const [first, salt, rounds] = process.argv.slice(2).map(Number);
  for (let n = first; n < cases.length; n++) {
    let out = "";
    const start = performance.now();
    for (let round = 0; round < rounds; round++) {
      let result;
      (seed(salt + cases[n].salt, round), (inputs = ""));
      try {
        result = cases[n].run();
      } catch (error) {
        result = "throws " + error.name + " " + error.code + ": " + quote("" + error.message, 300);
      }
      out += inputs + "\t" + result + "\n";
    }
    console.log(out + ((performance.now() - start) | 0) + "\n");
  }
}
