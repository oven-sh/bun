// Random patterns on random texts. Takes a seed and a number of patterns.
let seed = +process.argv[2];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const some = (count, make) => Array.from({ length: count }, make);

// prettier-ignore
const ATOMS = ["a", "a", "b", "b", "c", "k", "S", "ab", "abc", "ks", "aabb", "é ", " ", "é", "ÿ", "あ", "😀", "\\n", ".", ".", "[ab]", "[^a]",
  "[^]", "[]", "[a-cé]", "\\w", "\\W", "\\s", "\\S", "\\d", "[あ-ん]", "[^😀b]", "\\ud83d", "\\ude00", "\\u017f"];
const PROPERTIES = ["\\p{Lu}", "\\P{Ll}", "[^\\p{Script=Hiragana}a]"];
const SETS = ["[\\w--b]", "[[a-c]&&[^b]]", "[\\q{ab|c|}k]", "[^[^a]]"];
const COUNTS = ["*", "+", "?", "*", "+", "?", "{2}", "{0,2}", "{1,3}", "{2,}", "{0}", "{0,5}"];
const NARROW = [..."aaaabbbbccABksS1_ \n\réÉÿ", "abc", "KS"];
const WIDE = [..."aaabbc \nあい😀😁\u017f\u212a\u2028", "\ud83d", "\ude00", "ab"];

let groups, flags;
function atom() {
  if (groups && !below(40)) return "(?:\\" + (1 + below(groups)) + ")";
  if (flags.includes("v") && !below(4)) return pick(SETS);
  return pick(flags.includes("u") && !below(40) ? PROPERTIES : ATOMS);
}
function group(depth) {
  const opening = below(20) ? pick(["(?:", "("]) : pick(["(?i:", "(?-i:", "(?ms:", "(?-m:"]);
  groups += +(opening === "(");
  return opening + either(depth) + ")";
}
function term(depth) {
  const kind = below(depth ? 20 : 12);
  if (kind < 2) return pick(["^", "$", "\\b", "\\B"]);
  if (kind > 16) return "(" + pick(["?=", "?!", "?<=", "?<!"]) + either(depth - 1) + ")";
  const once = kind < 12 ? atom() : group(depth - 1);
  const count = kind < 12 && !below(50) ? "{0,300}" : pick(below(12) ? COUNTS : ["{0,16}", "{1,19}"]);
  return below(2) ? once : once + count + pick(["", "", "?"]);
}
const sequence = depth => some(pick([0, 1, 1, 2, 2, 2, 3, 3, 4]), () => term(depth)).join("");
const either = depth => some(pick([1, 1, 1, 2, 2, 3]), () => sequence(depth)).join("|");

for (let round = 0; round < +process.argv[3]; round++) {
  groups = 0;
  flags = pick(["g", "g", "y"]) + [..."ims"].filter(() => !below(3)).join("") + (below(20) ? pick(["", "", "u"]) : "v");
  const source = below(20) ? either(below(4)) : some(20, () => atom() + either(below(2)) + atom()).join("|");
  const pattern = new RegExp(source, flags);
  let out = "";
  for (let n = 0; n < 24; n++) {
    // Backtracking would take too long in a repeated group.
    const isLong = !below(4) && source.length < 60 && !/\)[*+{]/.test(source);
    const piece = () => pick(n % 3 ? NARROW : WIDE).repeat(isLong && !below(3) ? below(40) : 1);
    const text = some(below(10), piece).join("");
    let start = below(2) && below(text.length + 1);
    if (/[uv]/.test(flags) && text.codePointAt(start - 1) > 0xffff) start--;
    pattern.lastIndex = start;
    const match = pattern.exec(text);
    out += JSON.stringify([source, flags, text, start, match && match.index, match]) + "\n";
  }
  console.log(out);
}
