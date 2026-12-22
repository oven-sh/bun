const told = text => Buffer.from(String(text)).toString("utf8");
const wide = text => Buffer.from(String(text), "utf16le").toString("utf16le");
const collect = () => {
  if (typeof Bun !== "undefined") Bun.gc(true);
};
const unknown = JSON.parse('{"pass":null}');
unknown.pass = value => value;
const pass = value => unknown.pass(value);
const digest = text => {
  let n = 5;
  for (let i = 0; i < text.length; i++) n = (n * 33 + text.charCodeAt(i)) % 1000003;
  return n;
};
const line = (...values) => console.log(values.map(String).join(" "));

const sentence = "Three carts of oats, 2 of rye and 14 sacks of barley went to the mill on day 7.";
const sources = {
  narrow: told(sentence),
  wide: told(sentence + " жито 3 — 5"),
  narrowwide: wide(sentence),
  cut: told("xx" + sentence + "yy").slice(2, -2),
  widecut: told("ж" + sentence + "ж").slice(1, -1),
  sum: told(sentence.slice(0, 30)) + told(sentence.slice(30)),
  deep:
    told(sentence.slice(0, 9)) +
    (told(sentence.slice(9, 12)) + (told(sentence.slice(12, 40)) + told(sentence.slice(40)))),
  short: told("a1"),
  none: told("no digit in here"),
  empty: told(""),
  onlyone: told("the 9th"),
  edge255: told("e".repeat(254) + "1"),
  edge256: told("e".repeat(255) + "1"),
  edge257: told("e".repeat(256) + "1"),
  edge300: told("1" + "e".repeat(299)),
  long: told(sentence.repeat(60)),
  longone: told("z".repeat(5000) + "5" + "z".repeat(5000)),
  pairs: told("🌾1🌾22"),
};
const held = [];
const answers = {
  two: c => "<" + c,
  three: c => "<" + c + ">",
  five: c => "&#x" + c.charCodeAt(0).toString(16) + ";" + c + "|" + c,
  nine: c => c + "-" + c + "-" + c + "-" + c + "-" + c,
  left: c => "a" + c + "b" + c + "cdefghijklmnopqrstuvwxyz",
  right: c => "a" + (c + ("b" + (c + "cdefghijklmnopqrstuvwxyz"))),
  both: c => "a" + c + "z" + ("b" + c + "y"),
  template: (c, at) => `${c}@${at}`,
  number: (c, at) => at,
  fraction: (c, at) => at / 8,
  sumnumber: (c, at) => at + c + at,
  cutone: c => ("0123456789" + c).slice(3, 4),
  cut: c => ("the quick fox " + c + " jumps").slice(4, 15),
  cutmatch: c => c.slice(0, 1),
  cutlong: (c, at, whole) => whole.slice(0, 40),
  cut64: (c, at, whole) => whole.slice(0, 64),
  cut65: (c, at, whole) => whole.slice(0, 65),
  cutwide: c => ("жито" + c).slice(0, 3),
  cutnarrowofwide: c => ("ж" + c + "abc").slice(2, 4),
  widesum: c => "ж" + c + "—",
  accent: c => "é" + c + "ÿ",
  narrowwidesum: c => wide("n" + c) + "q",
  empty: c => "",
  emptysum: c => pass("") + pass(""),
  flat: c => "flat",
  big: c => "grain ".repeat(50) + c,
  itself: c => c,
  nothing: c => undefined,
  nil: c => null,
  truth: c => c > "3",
  object: c => ({ toString: () => "o" + c + "o" }),
  list: c => [c, "," + c],
  bigint: c => BigInt(c.charCodeAt(0)),
  kept: c => {
    const text = "k" + c + held.length;
    held.push(text);
    return text;
  },
  keptread: c => {
    const text = "r" + c + held.length;
    held.push(text);
    if (held.length % 3 === 0) digest(text);
    return text;
  },
  keptkey: c => {
    const text = "key" + c;
    held.push({ [text]: 1 }[text] + text);
    return text;
  },
  inner: c => ("p" + c + "q").replace(/[pq]/g, d => d + c + d),
  innerpattern: c => {
    /(\w)(\w)/.exec("xy" + c);
    return RegExp.$2 + c + RegExp.$1;
  },
  collects: (c, at) => {
    const text = "g" + c + at;
    if (at % 7 === 0) collect();
    return text;
  },
  whole: (c, at, whole) => whole.length + c,
};
const patterns = {
  digit: /[0-9]/g,
  digits: /[0-9]+/g,
  first: /[0-9]/,
  letters: /[aeiou]/g,
  empty: /(?=[0-9])/g,
  words: /\b[a-z]/g,
  sticky: /[A-Z]/y,
  missing: /☃/g,
};

for (const [answer, give] of Object.entries(answers)) {
  let sum = 0,
    count = 0,
    seen = "";
  for (const [source, text] of Object.entries(sources)) {
    for (const pattern of Object.values(patterns)) {
      pattern.lastIndex = 0;
      let got;
      try {
        got = pass(text).replace(pattern, give);
      } catch (error) {
        got = error.name;
      }
      sum = (sum * 7 + digest(got) + got.length) % 1000003;
      count += got.length;
      if (text.length < 20 && pattern === patterns.digits) seen += "[" + got.slice(0, 24) + "]";
      if (got === text) count++;
    }
  }
  line(answer, sum, count, seen);
}
line(
  "held",
  held.length,
  held.reduce((n, text) => (n * 3 + digest(String(text))) % 1000003, 1),
);

// Groups: none, one, two, three, four, optional ones, named ones.
const shapes = [
  [/\d/g, c => "a" + c],
  [/(\d)/g, (c, d) => d + c],
  [/(\d)(\d)?/g, (c, d, e) => d + "/" + e],
  [/(o)(f)( )/g, (c, d, e, f) => f + e + d],
  [/(t)(h)(e)( )/g, (c, d, e, f, g) => g + f + e + d],
  [/(?<n>\d)/g, (c, n, at, whole, groups) => groups.n + at],
  [/(x)|(a)/g, (c, x, a) => a + "" + x],
];
for (const [pattern, give] of shapes) {
  const got = pass(sources.narrow).replace(pattern, give),
    all = pass(sources.wide).replaceAll(pattern, give);
  line(pattern, got.length, digest(got), all.length, digest(all));
}

// A table in place of the function, some of its names missing.
const table = JSON.parse('{"a":"<a>","e":"","o":null,"1":"one"}');
line(pass(sources.narrow).replace(/[aeio1-4]/g, c => table[c]));
line(pass(sources.narrow).replace(/[aeio1-4]/g, c => table[c] || "{" + c + "}"));

// It ends by an exception, at the first, a middle and the last match; what it throws, or what cannot be made a text.
for (const at of [0, 2, 5]) {
  let count = 0,
    came = "";
  try {
    came = pass(sources.narrow).replace(/\d|o/g, c => {
      if (count++ === at) throw new Error("at " + count);
      return "s" + c;
    });
  } catch (error) {
    came = error.message;
  }
  line("throws", at, count, came);
  count = 0;
  try {
    came = pass(sources.narrow).replace(/\d|o/g, c => (count++ === at ? Symbol("s") : "s" + c));
  } catch (error) {
    came = error.name;
  }
  line("symbol", at, count, came);
  count = 0;
  try {
    came = pass(sources.narrow).replace(/\d|o/g, c =>
      count++ === at
        ? {
            toString() {
              throw new RangeError("r" + c);
            },
          }
        : "s" + c,
    );
  } catch (error) {
    came = error.name + error.message;
  }
  line("object", at, count, came);
}

// The place where the next match begins is set by the function: nobody asks it.
const moving = /\d/g;
line(
  pass(sources.narrow).replace(moving, c => {
    moving.lastIndex = 0;
    return c + "!" + c;
  }),
  moving.lastIndex,
);

// Very many matches, short and long answers in turn.
const field = told("q1w2 ".repeat(4000));
let turn = 0;
const grown = field.replace(/[0-9]/g, c =>
  ++turn % 5 === 0 ? "n".repeat(turn % 90) + c : turn % 5 === 1 ? "" : "(" + c + turn + ")",
);
line("many", grown.length, digest(grown));
const wider = field.replace(/[0-9]/g, c => (++turn % 997 === 0 ? "ж" + c : "(" + c + turn + ")"));
line("wider", wider.length, digest(wider));

// The same function over and over: the pattern, the function and the table are known.
let total = 0;
for (let i = 0; i < 3000; i++)
  total =
    (total * 3 + digest(pass(told("id" + i + "-" + i * 7)).replace(/\d/g, d => "[" + d + (i & 1 ? "]" : ")")))) %
    1000003;
line("again", total);
