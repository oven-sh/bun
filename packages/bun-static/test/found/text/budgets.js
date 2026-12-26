// Searches that spend their budget, so that Yarr finishes them. Each would take many seconds otherwise.

import { opaque, see } from "./common.js";

/** Its instructions differ from those of the literal, so it is interpreted. */
const made = re => new RegExp(opaque(re.source), re.flags + "im");
/** Other tests run at the same time. */
const seconds = () => process.cpuUsage().user / 1e6;
/** The result does not depend on the size or the count, so a small one gives what is expected. */
function seeQuick(literal, size, count, search, forms = [literal, made(literal)]) {
  if (!process.execPath.endsWith(".exe")) [size, count] = [8, 1];
  const many = text => opaque(text).repeat(size);
  for (const re of forms) {
    const end = seconds() + 4;
    for (let n = 1; n < count && seconds() < end; n++) search(re, many);
    see(() => [literal.source, search(re, many), seconds() < end]);
  }
}
/** In parts, a pattern that is made at run time is left to Yarr, which takes as long for these as it does in the engine. */
const seeQuickLiteral = (literal, ...rest) => seeQuick(literal, ...rest, [literal]);

// Many searches.
seeQuick(/^(\w+\s?)*$/, 40, 40, (re, many) => re.test(many("a") + "!"));
seeQuick(/"(?:[^"\\]+|\\.)*"|(!)$/u, 20, 40, (re, many) => re.exec('"' + many("é😀") + "!"));
seeQuick(/(?:x+)+y|!/y, 40, 20, (re, many) => re.test(many("x") + "-!"));
seeQuick(/^(?!(?:a+)+$)(a)/, 40, 40, (re, many) => re.exec(many("a") + "!"));
seeQuick(/(\d+,?)+x/g, 24, 10, (re, many) => (many("1") + " 2x").repeat(4).match(re));
// Many attempts, of which none takes long.
seeQuick(/\/\*.*?\*\/$/, 5e4, 2, (re, many) => re.exec(many("/* ") + "\n/* found */"));
seeQuick(/<!--(?:(?!-->).)*-->$/, 3e4, 1, (re, many) => re.exec(many("<!--") + "\n<!--a-->"));
// A lookahead that pushes nothing, and rounds that are skipped.
seeQuick(/(?=(?:ab)*c)a/, 2e5, 1, (re, many) => re.exec(many("ab") + " abc")[0]);
seeQuick(/1\d*?(?=[xy])[xy]/, 3e5, 1, (re, many) => re.exec(many("1") + " 12x")[0]);
// No group repeats.
seeQuick(/^\s+|\s+$/g, 1e5, 4, (re, many) => ("a" + many(" ") + "b ").replace(re, "").slice(-2));
seeQuick(/^.*a.*a.*a.*a.*b$/, 200, 20, (re, many) => re.test(many("a")));
// Runs that are read in chunks, and the way back through them.
seeQuickLiteral(/[^]+?[^b]*[xy]$/, 3e5, 1, (re, many) => re.test(many("a")));
seeQuick(/[^]+?[^b]*[xy]$/, 1e3, 1, (re, many) => re.test(many("aaaaaaax") + "!"));
seeQuickLiteral(/^[^]+?[^b]*([xy])$/, 3e5, 1, (re, many) => re.test(many("ā")));
seeQuickLiteral(/(?:a|c)[^]+?[^x]*x$/, 4e4, 1, (re, many) => re.test(many("a") + "x!"));
// The text lacks what every match has.
seeQuick(/(a*)\1[!#]/, 2e4, 1, (re, many) => re.test(many("a")));
seeQuick(/\D{0,300}?[a-z]{200}x\b/, 1e5, 4, (re, many) => re.test("x" + many("a")));
// A failed run is not read again, whatever comes before it.
seeQuickLiteral(/\Ba{2,}\b\W/, 3e5, 1, (re, many) => re.exec(many("a") + "b baa!")[0]);
seeQuick(/a\w* {1,60}$/, 1e6, 1, (re, many) => re.exec(many("a") + "!ab ")[0]);
seeQuickLiteral(/(?=.*x)a/, 3e5, 1, (re, many) => re.exec(many("a") + "\nax")[0]);
// The last run of a lookahead takes no more than it has to.
seeQuickLiteral(/(?=\S+)\D\d|(?!\w*)/, 3e6, 1, (re, many) => re.exec(many("a") + "1")[0]);
// Each try gets into the run further to the left.
seeQuickLiteral(/a{2,}.*$/, 5e5, 1, (re, many) => re.exec(many("a") + "\naa")[0]);
seeQuick(/a+(.{3,})b/, 100, 1, (re, many) => re.exec(many("a") + "b" + many("c"))[1]);
seeQuick(/.{0,60}.{0,60}.{0,60}[!#]/, 1e5, 1, (re, many) => re.test(many("a")));
// A search with a counted group goes on to its match.
seeQuickLiteral(/(?:\w|%\d\d){1,255}@/, 1e6, 1, (re, many) => re.exec(many("a") + " b@")[0]);
// A lookahead that has matched has not failed.
seeQuick(/(?=.*x)\w(?=x)/, 100, 1, (re, many) => re.exec(many("a") + "bx")[0]);

// What is skipped must not have a match. Each of these is just outside of it.
const long = opaque("a").repeat(100);
see(() => /..\d*[x-z]/.exec(opaque("ab1111-2x")));
see(() => /(\w).*-\1/.exec("b" + long + "-a"));
see(() => /^[^]*(?<![a-z])[a-z]*[xy]/.exec("bx " + long));
see(() => /^[^]*?(?:b|(?=a))(\w{2,})[xy]/.exec(long + " bcdx"));
see(() => /^\w*(?=a{50}|b)(\w{2,})(?<=baa)/.exec("b" + long));

// This is refused before it is compiled.
see(() => new RegExp(opaque("(a)*").repeat(3e5)).flags);
see(() => new RegExp(opaque("a").repeat(2 ** 20 + 1)).flags);
