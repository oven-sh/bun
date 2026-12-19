import { opaque, see } from "./common.js";

const made = (source, flags = "") => new RegExp(opaque(source), flags);
const [long, wide] = [opaque("a").repeat(4e5), opaque("\u{1f600}a").repeat(2e5)];

// Bun takes the escape of any character outside of ASCII.
see(() => [new RegExp("\\\u2019", "u").test(opaque("\u2019")), made("[a\\\xe9]+", "u").exec("xa\xe9")]);
for (const source of ["(?<a>.)\\k", "[\\k](?<a>.)", "(?<=a)\\k", "a{536870913,536870912}", "a{536870913}"])
  see(() => made(source).test("ak"));
see(() => made("[\\P{Any}-a]", "u").test("-"));
for (const pattern of [/./gu, /(?:)/guy]) {
  pattern.lastIndex = 1;
  see(() => Array.from(opaque("\u{1f600}").matchAll(pattern), match => match.index));
}

see(() => ["\u1f80\u1f88", "\u1ffc\u1ff3", "\u01c5\u01c6", "\u1f00\u1f08"].map(text => /(.)\1/i.test(opaque(text))));

see(() => /(?:a|ab)+(?=(?:b|bc)+d)/.exec(opaque("abbcd")));

// Each of these took minutes, or never ended.
see(() => /^(\w+\s?){1,30}$/.test(long.slice(0, 48) + "!"));
see(() => made("^(?:a|a){1,60}$").test(long.slice(0, 48) + "!"));
see(() => made("^" + "(?:a|\\w)".repeat(47) + "$").test(long.slice(0, 48) + "!"));
for (const pattern of [/.*?[xy].*/, /.*[xy].*/u, made(".*?[yz].*"), made(".*[yz].*", "u")])
  for (const text of [long, wide]) see(() => [pattern.test(text), (text + "\nby").search(pattern)]);
see(() => made("(?<=" + long + ")").source.length);
see(() => made("(?:".repeat(1e4) + long + ")".repeat(1e4)).source.length);
see(() => made("(?:ab){9000}".repeat(1e4)).test("a"));
see(() => made("(".repeat(3e6)).source.length);
