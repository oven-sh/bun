import * as jsdiff from "diff";
import { bench, run, summary } from "../runner.mjs";

const lines = (count, line) => Array.from({ length: count }, (_, i) => line(i) + "\n").join("");
const code = i => (i % 5 === 4 ? "}" : `  const value${i} = compute(${i}, "argument");`);
const edited =
  (every, base = code) =>
  i =>
    i % every === every >> 1 ? `// edited ${i}` : base(i);
const wide = i => code(i) + " // 世界";

const texts = {
  "5 lines, 1 edit": [lines(5, code), lines(5, edited(5))],
  "1,000 lines, 1 edit": [lines(1000, code), lines(1000, edited(1000))],
  "1,000 lines, 25 edits": [lines(1000, code), lines(1000, edited(40))],
  "1,000 lines, 25 edits, UTF-16": [lines(1000, wide), lines(1000, edited(40, wide))],
  "1,000 lines, rewritten": [lines(1000, code), lines(1000, i => code(i + 1000))],
  "1,000 lines, reversed": [lines(1000, code), lines(1000, i => code(999 - i))],
  "1,000 lines, new file": ["", lines(1000, code)],
  "50,000 lines, 1 edit": [lines(50_000, code), lines(50_000, edited(50_000))],
  "50,000 lines, 100 edits": [lines(50_000, code), lines(50_000, edited(500))],
};

function compare(name, native, js) {
  summary(() => {
    if (typeof Bun !== "undefined") bench(`Bun.diff ${name}`, native);
    bench(`diff ${name}`, js);
  });
}

for (const [name, [a, b]] of Object.entries(texts)) {
  compare(
    `lines, ${name}`,
    () => Bun.diff.lines(a, b),
    () => jsdiff.diffLines(a, b),
  );
  compare(
    `hunks, ${name}`,
    () => Bun.diff.hunks(a, b),
    () => jsdiff.structuredPatch("a", "b", a, b, undefined, undefined, { context: 3 }),
  );
}

let seed = 1;
const random = below => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % below;
const vocabulary = "the quick brown fox jumps over a lazy dog and then it runs back into those woods.".split(" ");
const word = () => vocabulary[random(vocabulary.length)];
const prose = Array.from({ length: 55_000 }, word);
const revised = prose.map((it, i) => (i % 1100 === 550 ? word() : it));

for (const [name, fox] of Object.entries({ "Latin-1": "fox", "UTF-16": "狐", "surrogate pairs": "🦊" })) {
  const [a, b] = [prose, revised].map(words => words.join(" ").replaceAll("fox", fox));
  compare(
    `chars, 256 KB, 50 edits, ${name}`,
    () => Bun.diff.chars(a, b),
    () => jsdiff.diffChars(a, b),
  );
  compare(
    `words, 256 KB, 50 edits, ${name}`,
    () => Bun.diff.words(a, b),
    () => jsdiff.diffWordsWithSpace(a, b),
  );
}

// Too many edits to search the texts themselves, and too slow with `diff`.
if (typeof Bun !== "undefined") {
  const words = Array.from({ length: 900_000 }, word);
  const [a, b] = ["'", '"'].map(quote => words.map((it, i) => (i % 300 ? it : quote + "🦊")).join(" "));
  bench("Bun.diff chars, 4 MB, 3,000 edits", () => Bun.diff.chars(a, b));
  bench("Bun.diff words, 4 MB, 3,000 edits", () => Bun.diff.words(a, b));

  // Without a look ahead, the search gets almost to the end before it gives up.
  const han = first => String.fromCharCode(first + random(3000));
  const before = Array.from({ length: 20_000 }, () => han(0x4e00)).join("");
  const after = Array.from(before, (it, i) => (i % 160 && i < 19_400 ? it : han(0x7000))).join("");
  bench("Bun.diff chars, 40 KB, 120 edits and a new end", () => Bun.diff.chars(before, after));
}

const [a, b] = texts["1,000 lines, 25 edits"];
const patch = jsdiff.createPatch("file", a, b);
const [oldLine, newLine] = ["const total = price * count + tax;", "const sum = price * amount + tax - rebate;"];
const [oldArray, newArray] = [a.split("\n"), b.split("\n")];

compare(
  "createPatch",
  () => Bun.diff.createPatch(a, b, { oldFileName: "file" }),
  () => jsdiff.createPatch("file", a, b, undefined, undefined, { context: 3 }),
);
compare(
  "parsePatch",
  () => Bun.diff.parsePatch(patch),
  () => jsdiff.parsePatch(patch),
);
compare(
  "applyPatch",
  () => Bun.diff.applyPatch(a, patch),
  () => jsdiff.applyPatch(a, patch),
);
compare(
  "words",
  () => Bun.diff.words(oldLine, newLine),
  () => jsdiff.diffWordsWithSpace(oldLine, newLine),
);
compare(
  "chars",
  () => Bun.diff.chars(oldLine, newLine),
  () => jsdiff.diffChars(oldLine, newLine),
);
compare(
  "arrays, 1,000 strings",
  () => Bun.diff.arrays(oldArray, newArray),
  () => jsdiff.diffArrays(oldArray, newArray),
);
compare(
  "arrays, 8 strings",
  () => Bun.diff.arrays(oldLine.split(" "), newLine.split(" ")),
  () => jsdiff.diffArrays(oldLine.split(" "), newLine.split(" ")),
);

await run();
