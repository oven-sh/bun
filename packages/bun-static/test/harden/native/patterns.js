// Patterns that come with texts which match them, almost match them, or only do so far from the start.

import { below, disguised, length, pick, position, reseed, times } from "./data.js";

// Each has some of its members.
const SETS = Object.entries({
  ...{
    ".": "a é€😀",
    "\\d": "019",
    "\\D": "a€",
    "\\w": "aZ_1",
    "\\W": " é€ſ",
    "\\s": " \n\xa0\u2028\ufeff",
    "\\S": "aÿĀ",
    "[ab]": "ab",
    "[^a]": "bÿš",
    "[a-z]": "aksz",
    "[^]": "\n\0😀",
    "[^\\n]": "a Ċ",
  },
  ...{
    "[\\x80-\\xff]": "\x80éÿ",
    "[^\\0-\\x7f]": "\x80ÿĀ漢",
    "[\\xfe-\\u0101]": "þÿĀā",
    "[a€]": "a€",
    "[€-漢]": "€ア漢",
    "[\\ud800-\\udfff]": "\udc00\ud83d",
    "[\\w.\\-]": "a.-",
    "[\\0-\\x1f]": "\0\x1f",
    "[^\\sa-c€]": "d₭",
  },
});
const POINTS = Object.entries({
  "\\p{L}": "aé漢𐐀",
  "\\P{L}": "1€😀",
  "\\p{Lu}": "AÉ𐐀",
  "[😀-😏a]": "a😀😏",
  "[^😀]": "a😁",
  "[\\p{N}\\p{M}_]": "1²\u0301_",
  "😀": "😀",
  "𐐀": "𐐀",
});
const LETTERS = [..."aaabbcAks1 _=éÿµß€漢Āš"];
const WORDS = ["ab", "abc", "the", "aab", "key=", "é€", "some-longer-word-that-has-more-than-32"];
const COUNTS = [
  ["?", 0, 1],
  ["?", 0, 1],
  ["{2}", 2, 2],
  ["{1,3}", 1, 3],
  ["*", 0, 40],
  ["*", 0, 40],
  ["+", 1, 40],
  ["+", 1, 40],
  ["{2,}", 2, 40],
  ["{0,17}", 0, 18],
  ["{15,33}", 14, 34],
];
const STUBBORN = "(?:(?:x|[xz])+y|)";

/** "degree" is about that of the polynomial for its time. */
export function patternOf(seed) {
  reseed(seed, 1);
  const [flags, captures] = [
    pick(["", "", "", "i", "m", "s", "u", "iu", "msu", "v"]) + pick(["", "g", "g", "dg", "y"]),
    [],
  ];
  let degree = 1;
  const fixed = (source, text = source) => ({ source, sample: () => text });
  function single() {
    const [source, members] = pick(/[uv]/.test(flags) && !below(3) ? POINTS : SETS);
    return below(3) ? { source, sample: () => pick([...members]) } : fixed(pick(LETTERS));
  }
  function group(depth, open = pick(["(", "(?:"])) {
    const n = open === "(" && captures.push("");
    const { source, sample } = choice(depth - 1);
    return {
      source: open + source + ")",
      sample: () => (n ? (captures[n - 1] = sample()) : open === "(?:" || !below(4) ? sample() : ""),
    };
  }
  function term(depth) {
    const [way, n] = [below(20), below(captures.length)];
    if (way < 1) return fixed(pick(["^", "$", "\\b", "\\b", "\\B"]), pick(["", "", " ", "\n"]));
    if (way < 2 && depth) return group(depth, pick(["(?=", "(?!", "(?<=", "(?<!"]));
    if (way < 4 && captures.length) return { source: "(?:\\" + (n + 1) + ")", sample: () => captures[n].slice(0, 99) };
    if (way < 8) return fixed(pick(WORDS));
    const inner = way < 12 && depth ? group(depth) : single();
    if (below(2)) return inner;
    const [count, least, most] = pick(COUNTS);
    const isAmbiguous = /[|*+,]|[^(]\?/.test(inner.source);
    // Bun gives up on what has too many choices.
    if (isAmbiguous && (least > 2 || degree > 9 || inner.source.split(/[|*+,?]/).length > 7)) return inner;
    degree += isAmbiguous && most > 1 ? 9 : most > 3;
    return {
      source: inner.source + count + pick(["", "", "?"]),
      sample: () => times(least + length(isAmbiguous ? 2 : most - least), inner.sample).join(""),
    };
  }
  function choice(depth) {
    const ways = times(pick([1, 1, 1, 1, 2, 3, depth ? 1 : 14]), () =>
      times(1 + below(1 + depth + below(2)), () => term(depth)),
    );
    return {
      source: ways.map(terms => terms.map(x => x.source).join("")).join("|"),
      sample: () =>
        pick(ways)
          .map(x => x.sample())
          .join(""),
    };
  }
  const { source, sample } = choice(2);
  return {
    source: (seed % 20 ? pick(["", "", "", "", "", "^"]) : STUBBORN) + source + pick(["", "", "", "$"]),
    flags,
    sample,
    degree,
  };
}

function textFor({ source, sample, degree }) {
  const [most, s] = [[0, 6000, 1200, 100, 40, 20][degree] ?? 9, sample()];
  const changed = (s, at = below(s.length)) =>
    s.slice(0, at) +
    pick(["", pick(LETTERS), String.fromCharCode(s.charCodeAt(at) ^ pick([1, 32, 128, 256]))]) +
    s.slice(at + 1);
  const filler = () =>
    "".padEnd(
      length(most),
      pick([changed(s), s.slice(0, below(4)) + "\n", s.slice(0, -1) + "~", s.slice(1), pick(LETTERS), "~"]),
    );
  let text = times(1 + below(5), () =>
    pick([sample, sample, filler, filler, () => changed(sample()), () => sample().toUpperCase()])(),
  ).join("");
  text = below(2) ? text.slice(0, most) : text.slice(-most);
  // This takes long enough for Yarr to take over.
  if (source.startsWith(STUBBORN) && degree < 4 && !/\\\d/.test(source) && !below(1000)) text = "x".repeat(28) + text;
  return below(2) ? text : Buffer.from(text, "latin1").toString("latin1");
}

/** Without a literal, the pattern is made now. */
export function exercise(seed, literal) {
  const [next, made] = [below(2 ** 31), patternOf(seed)];
  const pattern = literal ?? new RegExp(made.source, made.flags);
  reseed(next, 2);
  return times(6, () => {
    const text = disguised(textFor(made));
    pattern.lastIndex = below(3) ? 0 : position(text.length);
    // Bun is not of one mind about the middle of a pair.
    if (text.codePointAt(pattern.lastIndex - 1) > 0xffff) pattern.lastIndex--;
    const found = pick([
      s => pattern.exec(s),
      s => pattern.exec(s),
      s => pattern.test(s),
      s => s.replace(pattern, "<$1>"),
      s => s.search(pattern),
      s => s.replace(/^x+/, "").split(pattern, 9),
    ])(text);
    return JSON.stringify([found, found?.index, found?.indices, pattern.lastIndex]);
  });
}
