import { below, digest, rounds, seeFlat, textOf } from "./common.js";

const graphemes = new Intl.Segmenter();
const narrow = ["a", "\r", "\n", "\r\n", "\xe9", "\xad", "\xa9"];
const wide = [
  ...narrow,
  ..."\u0301\u200d\ufe0f\u{1f468}\u{1f3fd}\u{1f1ef}\u{1f1f5}\u1100\u1161\u11a8\u0915\u094d\u0600\udc00\ud800",
];
for (let n = 0; n < 200 * rounds(); n++) {
  const text = textOf(
    [narrow, wide, wide.filter(() => !below(6)).concat(wide[below(wide.length)])][n % 3],
    below(n & 1 ? 9 : n & 14 ? 900 : 5e4),
  );
  const segments = graphemes.segment(text);
  let sum = 0;
  for (const { segment, index, input } of segments) sum = digest(segment + index + input.length, sum);
  const other = below(2) ? segments : graphemes.segment(text);
  const some = Array.from({ length: 8 }, () => other.containing(below(text.length + 2) - 1));
  console.log(sum, [...other].length, some.map(one => one && [one.index, one.segment.length]).join(" "));
}
console.log(graphemes.segment(textOf(wide, 3e4))[Symbol.iterator]().next().value.segment.length);
for (const pieces of [narrow, wide]) {
  const text = textOf(pieces, 3000);
  const segments = graphemes.segment(text);
  let sum = 0;
  for (let n = 0; n < 3 * text.length; n++) {
    const found = segments.containing((n % (text.length + 2)) - 1);
    sum = digest(found ? found.segment + found.index : "none", sum);
  }
  console.log(sum, [...segments].length);
}
for (const piece of ["a\r\n", "\u65e5\u0301"])
  seeFlat(
    size => piece.repeat(size),
    text => {
      for (const { segment } of graphemes.segment(text))
        return segment + graphemes.segment(text).containing(text.length - 1).segment;
    },
  );

const letters = [..."aAbBzZ019 _-.\t\0\x7f", "ch", "aa", "10"];
const locales = ["en", "de", "fr", "fr-CA", "sv", "da", "cs", "th", "ja", "nl", "en-GB"];
const all = locales.flatMap(locale => [
  new Intl.Collator(locale),
  new Intl.Collator(locale, { numeric: true, sensitivity: "base" }),
]);
for (let n = 0; n < 500 * rounds(); n++) {
  const pieces = n & 1 ? letters : [...letters, ..."\xe4\xe9\xf4\xb7l\u0301\u65e5"];
  const start = textOf(pieces, below(3) * 40);
  const [a, b] = [start + textOf(pieces, below(4)), start + textOf(pieces, below(4))];
  console.log(a.localeCompare(b), all.map(collator => collator.compare(a, b)).join(""));
}
seeFlat(
  size => "ab".repeat(size),
  text => text.localeCompare(text.slice(1)),
);
