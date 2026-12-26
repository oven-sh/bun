// Methods of strings of each width and length, JSON, and searches that skip ahead.
import { fullTable as table } from "./show.mjs";

let seed = 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const textOf = (pieces, count) => Array.from({ length: count }, () => pieces[below(pieces.length)]).join("");
const NARROW = [..."ab1 \t\n.,/@%\xe9\xa0", "  ", "word", "%41", "%e9", "%u", "%u3042", "%4", "a@b.c"];
const WIDE = [...NARROW, "\u3042", "\u2028", "\u012c", "\u{1f600}", "\ud83d", "\ude00"];
const LENGTHS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 11, 14, 17, 30, 70, 200];
const PARTS = ["", " ", ",", "a", "word", "\xe9", "\u3042", "a@b.c", "1 "];
// prettier-ignore
const PATTERNS = [
  /\s+$/, /\s*$/g, /^\s+|\s+$/g, /\s+$/gm, /\.?\w*$/, /(?:a|word|%)+$/g, /(\w)\1*$/, /(?<=\s)\w+$/, /(?<!^)\w+(?=$)/, /\w+$(?<!a)/, /\b\w+$|^,/g,
  /[\s\u{1f600}]+$/u, /[\ude00\w]+$/u, /^\w+$/m, /\w+$|,/g, /\w*$/y, /(?:\w|$){2,}$/, /(?=(\w+))\w+$/, /[\w.]+@\w+\.\w/g, /\s*,\s*/g,
];
const pieces = s => Array.from({ length: 28 }, (_, n) => s.slice(n % 3, n));
const whole = s => [s.trimStart(), s.trimEnd(), s.trimLeft(), s.trim(), s.toString(), s.valueOf(), s.charCodeAt()];
const characters = s => [[...s], Array.from(s), [0, ...s], Object.keys(s).map(n => s[+n]), pieces(s)];
const escapes = s => [escape(s), unescape(s), unescape(escape(s)) === s, s.normalize("NFD")];
const searches = (s, part) => [
  s.split(part),
  s.split(part, 3),
  [0, 1, 9, s.length - 1].map(at => [s.indexOf(part, at), s.lastIndexOf(part, at), s.startsWith(part, at)]),
  [s.includes(part), s.endsWith(part), s.endsWith(s.slice(-20)), s.startsWith(s.slice(0, 20) + part)],
];
const matches = (re, s) => [s.search(re), s.replace(re, "<$&>"), s.split(re), ((re.lastIndex = 2), re.exec(s)?.index)];
function appended(s, other) {
  let [out, before] = ["", ""];
  for (const c of s) {
    out += c + ",";
    if (c === "a") before = out;
    out += `<${c}${other}>`;
    out += c.length;
    out += other + ";";
    out += String.fromCharCode(c.charCodeAt(0) * 3 - 40.5);
    if (out.length < 30) out += `${out}.`;
  }
  return [out, before];
}

const VALUES =
  "0 -0 1 -1 01 -01 - 1. .5 -.5 0.5 -0.0 1.25 0.1e1 1E2 1e 1e+ 1e-- 1.e1 123456789012345 1234567890123456 0.12345678901234";
const MORE =
  '9007199254740993 123456789012345678901234 1.2.3 true tru truex false fals null nul "a" "\u3042" {} [1.5,2]';
const DOCUMENTS = ["X", " X ", "[X]", '{"a":X}', '{"a":X,"a":1}', '{"a":X', '{"a":X,}', '{"\u3042":X,"\u0161":2}'];
DOCUMENTS.push('["\u3042",{"a":X,"a key of 22 characters":X},{"a":1,"a key of 22 character\u0173":X},{"a" : X}]');

setTimeout(() => {
  const texts = [NARROW, WIDE, NARROW, WIDE].flatMap(pieces => LENGTHS.map(count => textOf(pieces, count)));
  for (const f of [whole, characters, escapes]) table("texts", f, texts);
  table("searches", searches, texts, PARTS);
  table("matches", matches, PATTERNS, texts);
  table("appends", appended, texts, ["", "x", 1.5, "\u3042", null, { valueOf: () => 1, toString: () => "2" }]);
  table("receivers", (name, x) => ""[name].call(x), ["valueOf", "trimEnd"], [Object("a "), 1, null]);
  table("parse", (text, x) => JSON.parse(text.replaceAll("X", x)), DOCUMENTS, `${VALUES} ${MORE}`.split(" "));
  const digits = count => textOf("01234567890099", count);
  const decimals = Array.from({ length: 4000 }, () => `${1 + below(9)}${digits(below(18))}.${digits(1 + below(18))}`);
  for (let zeros = 0; zeros < 22; zeros++)
    for (let count = +!zeros; count < 22; count++)
      for (const sign of ["", "-"]) decimals.push(`${sign}0.${"0".repeat(zeros)}${digits(count)}`);
  for (const x of [...decimals, "0", "-0", "1", "5", "2.4703282292062327", "2.4703282292062328", "1.7976931348623159"])
    for (const exponent of [below(30), -below(30), below(700) - 350, "+01", 308, -324, 9999, -9999, 1e20])
      decimals.push(x + "eE"[below(2)] + exponent);
  for (let count = 0; count < 22; count++) decimals.unshift("9".repeat(count + 1), 1 + digits(count));
  console.log(JSON.parse(`[${decimals}]`).filter((x, n) => !Object.is(x, +decimals[n])));

  const contents = [];
  for (let length = 0; length < 36; length++)
    for (const odd of ["", "\xe9", "\xff", "\u0122", "\u3042", "\\n", '\\"', "\\", "\n", "\0"])
      contents.push(textOf("ab", length) + odd, odd + textOf("ab", length));
  const quoted = ['["X","X"]', '["X', '["X"', '["X",', '["X",]', '["X" , "X"\n]', '{"a":"X"}', '{"a":"X'];
  quoted.push('["X",{"a":"X"},"X","\u3042 and sixteen more"]');
  table("quoted", (text, x) => JSON.parse(text.replaceAll("X", x)), quoted, contents);

  const tree = depth => (depth ? "(" + tree(depth - 1) + "," + tree(depth - 1) + ")" : texts[below(19)]);
  console.log(tree(11));

  const numbers = [0, 9, 10, 999, 1000, 1023, 1024, 10001, 99999, 100000, 999999, 1e6, 1e8].flatMap(n =>
    [0, 0.5, 0.25, 0.1, 0.001, 0.000001, 0.999999, 0.100001, 1e-7].flatMap(x => [n + x, -n - x]),
  );
  table("numerals", x => [`${x}`, "<" + x + ">", `${x | 0}`, [x, x].join(), JSON.stringify([x, { x }])], numbers);
  const written = [];
  for (let length = 0; length < 100; length++)
    for (const odd of ["", '"', "\\", "\x1f", " !#\x7f\xa2", "\u3042"])
      written.push(textOf("ab", length) + odd, odd + textOf("ab", length));
  table("written", s => [JSON.stringify({ [s]: [s] }), JSON.stringify([{ s }], null, 1)], written);
  const words = ["true", "false", "null", "tru", "fals", "nul", "truee", "falsy", "nulL", "{}", "[]", "{", "[", ";"];
  table("words", (text, x) => JSON.parse(text.replace("X", x)), ["[X]", "[X", "[X,1]", '{"a":X}', "[[X] ]"], words);
  // The loop is too long for its string to get room.
  function escaped(s, states) {
    let out = "";
    for (let n = -1; n <= s.length; n++) {
      const c = s.charAt(n);
      if (c === "," || c === ".") out += "&" + c + ";";
      else if (c === "/" || c === "1") out += c.charCodeAt();
      else if (c === "@" && n % 2) states.push(out);
      else if (c === "%" && n < 20) out += out;
      else if (c === "\t") out += `<${n}:${c}:${s.charAt(n + 0.5)}>`;
      else out += c;
    }
    return [out, states];
  }
  table("escaped", s => escaped(s, []), texts);

  const dates = [
    new Date(0),
    { at: new Date(1.7e12) },
    new Date(-1),
    new Date(-6.1e13),
    new Date(-6.3e13),
    new Date(NaN),
  ];
  dates.push(Object.assign(new Date(1), { a: 1 }), Object.assign(new Date(1), { toJSON: key => key }));
  table("stringify", x => JSON.stringify([x]), dates);
});
