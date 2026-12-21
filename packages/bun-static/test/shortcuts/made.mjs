// Patterns that are made at run time, over and over. See kept_patterns.h, group_names.h and patterns.h.
import { fullTable as table } from "./show.mjs";

const TEXTS = ["", "a", "ab-12 cd", "Ab\n3", "\xe9_\u3042 x9", "a\u{1f600}b\ud83d", "]&-", "\u{1f1f3}\u{1f1f4}"];
const SOURCES = String.raw` a (?:) / \w+ ^\d|b$ (?<l>[a-z])(?<d>\d)? (?<x>a)|(?<x>b) (?<__proto__>.)(.) . ( \ude00`;
const hidden = text => JSON.parse(JSON.stringify(text));
const uses = re =>
  TEXTS.map(s => [
    re.test(s),
    re.lastIndex,
    re.exec(s)?.groups,
    RegExp.$1,
    s.match(re),
    s.search(re),
    s.split(re),
    s.replace(re, "[$<l>|$<d>|$<x>|$<__proto__>|$<>|$1|$<l"),
    s.replace(re, (...args) => JSON.stringify(args)),
    ((re.lastIndex = 2), re.exec(s)?.index),
  ]);
const often = make => [0, 1, 2, 3].map(() => make()).map(re => [String(re), re.mark, (re.mark = 1), uses(re)]);

const MEMBERS = String.raw` a a-z \d \D \W \S \p{L} \P{L} \p{Emoji} \u{1f600} \ud83d \] \- \& & ^ \\ \u3040-\u{20000}`;
const SETS = String.raw`[a] [^a] \q{ab|c} \w--a \w&&\d \p{RGI_Emoji_Flag_Sequence} \p{Basic_Emoji}`;
function matchesOfClass(start, first, second) {
  const source = start + first + second + "]+";
  return ["gv", "giv"].map(flags => TEXTS.join("\\^").match(new RegExp(source, flags)));
}

setTimeout(() => {
  const sources = hidden(SOURCES).split(" ");
  const flags = [undefined, "", "g", "ig", "y", "gu", "uy", "d", "gg", "x", null];
  table("new", (source, flags) => often(() => new RegExp(source, flags)), sources, flags);
  table("call", source => often(() => RegExp(source)), sources);
  table("copy", (re, flags) => often(() => new RegExp(re, flags)), [/\w/g, RegExp(sources[6], "y")], flags);
  table("same", re => [RegExp(re) === re, RegExp(re, "") === re, new RegExp(re) === re], [/a/]);
  table("text", (source, s) => [s.match(source), s.search(source), RegExp.lastMatch], sources, TEXTS);
  const subjects = [undefined, null, true, 1.5, -0, 5n, Symbol(), [12]];
  table("subjects", (re, x) => [re.test(x), re.exec(x), RegExp.input, re.exec()], [/\w/, /(?<a>.)/g, /./d], subjects);
  table("lists", (re, s) => [[...s.matchAll(re)], Array.from(s.matchAll(re))], [/\w?/g, /(?<a>.)/gu], TEXTS);
  class Derived extends RegExp {}
  table("derived", source => new Derived(source) instanceof Derived, ["a", "a", "a", "a"]);

  // More than there is room for.
  let sum = 0;
  for (let n = 0; n < 9000; n++) {
    const id = Math.floor(n / 3) % 2500;
    sum += +new RegExp(`(?<g${id}>${id})|${"x".repeat(id % 200)}y`).exec(`-${id}-`).groups["g" + id];
  }
  console.log(sum);

  const members = hidden(MEMBERS + " " + SETS).split(" ");
  table("classes", matchesOfClass, ["[", "[^"], members, members);

  table("modifiers", source => "aAk1".match(new RegExp(hidden(source), "gv")), [
    "(?i:[^\\P{Ll}])",
    "(?si:\\P{Ll})[a]?",
  ]);
  const unnamed = new RegExp(hidden("(?<zork>\\w)(?<blip>\\d)"), "g");
  const uses = Array.from({ length: 500 }, () => [
    "a1 b2".replace(unnamed, "$<blip>$<zork>"),
    unnamed.exec("a1").groups,
  ]);
  console.log(new Set(uses.map(use => JSON.stringify(use))).size, JSON.stringify(uses.at(-1)));

  const compiled = new RegExp(sources[1]).compile("b", "g");
  table("compiled", () => [String(new RegExp(sources[1])), String(new RegExp(compiled, "i"))], [0, 1, 2]);
});
