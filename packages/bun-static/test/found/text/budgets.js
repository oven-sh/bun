// Searches that spend their budget, so that Yarr finishes them. Each would take many seconds otherwise.

import { opaque, see } from "./common.js";

/** Its instructions differ from those of the literal, so it is interpreted. */
const made = re => new RegExp(opaque(re.source), re.flags + "im");
/** Other tests run at the same time. */
const seconds = () => process.cpuUsage().user / 1e6;
/** The result does not depend on the size or the count, so a small one gives what is expected. */
function seeQuick(literal, size, count, search) {
  if (!process.execPath.endsWith(".exe")) [size, count] = [8, 1];
  const many = text => opaque(text).repeat(size);
  for (const re of [literal, made(literal)]) {
    const end = seconds() + 4;
    for (let n = 1; n < count && seconds() < end; n++) search(re, many);
    see(() => [literal.source, search(re, many), seconds() < end]);
  }
}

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

// This is refused before it is compiled.
see(() => new RegExp(opaque("(a)*").repeat(3e5)).flags);
see(() => new RegExp(opaque("a").repeat(2 ** 20 + 1)).flags);
