// Searches that skip to a text which every match has. The build knows one half of the patterns.
let seed = 7;
const next = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % 65521) % n;
const pick = list => list[next(list.length)];
const REPEATS = [
  "\\w+",
  ".*",
  "[^\\n]*?",
  "(a|bc)+",
  "^.*",
  "[a-cあ]*",
  "(\\w)[ab]*\\1",
  "(?:xy)?\\S+",
  "(?<=xy)a*",
  "(?!xy)\\w*",
];
const TEXTS = [
  "xy",
  "x",
  "(?:xy|z)",
  "(xy)+",
  "xy?z",
  "(?=xy)x",
  "\\bxyz",
  "xあy",
  "(?:xy){2}",
  "(?:xy)*z",
  "é",
  "xy|z",
];
const sources = Array.from({ length: 150 }, () => [
  pick(["", "", "a", "z?"]) + pick(REPEATS) + pick(TEXTS) + pick(["", "", "$", ".*", "a", "\\w+z"]),
  pick(["g", "gm", "gu", "gi"]),
]);
const known = sources.map(([source, flags]) => new RegExp(source, flags));

seed = process.argv.length;
for (let round = 0; round < 24; round++) {
  const rare = ["xy", "xyz", "z", "x", "xyxy", "xz", "é", "XY", ...(round % 2 ? ["xあy", "あ", "😀xy"] : [])];
  const text =
    Array.from({ length: 6000 }, () => (next(20 + 80 * round) ? pick("aaabbcc \n") : pick(rare))).join("") + pick(rare);
  const digest = pattern =>
    [...text.matchAll(pattern)].reduce((sum, m) => (31 * sum + m.index + 7 * m[0].length) % 997, 0);
  console.log(known.map(digest).join());
  console.log(sources.map(([source, flags]) => digest(new RegExp(source + "()", flags))).join());
}
