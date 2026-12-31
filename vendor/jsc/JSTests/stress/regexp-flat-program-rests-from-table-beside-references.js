//@ runDefault("--useRegExpJIT=0", "--validateRegExpFlatProgram=1")
//@ runDefault("--useRegExpJIT=0", "--useRegExpImageMode=1")
//@ runDefault("--useRegExpImageMode=1")
//@ runDefault

// A search for a partner that is not there. Each attempt has a group with bounds of its own, so the table of failed searches is asked again and again and never holds an answer. The flat program
// then rests from the table, and goes back to it every so often. A search that began in a rest is not entered, and one that began before it is. Validation compares results and turns with the bytecode.
// This guards the answers, not the speed: it passes without the rests too. microbenchmarks/regexp-backreference-no-partner.js measures the speed.
function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(what + ": " + actual + " instead of " + expected);
}
const show = match => match && match.index + ":" + match[0].length + ":" + match.slice(1).map(group => group === undefined ? "-" : group.length > 20 ? group.length : group).join(",");
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join("");

const word = i => "w" + (i * 7919 + 100000).toString(36);
const words = repeat(210, i => word(i) + " ");
const tags = repeat(90, i => "<" + ["div", "p", "li"][i % 3] + " x>item " + i + "</b>");
const stars = "*b".repeat(380);

for (const [source, flags, subject, partner, expected] of [
    ["(\\*\\*|__|\\*|_)(.+?)\\1(?!\\w)", "", stars, "*", "0:761:*,759"],
    // The JIT counts the turns of these.
    ["\\b(\\w+)\\b(?:\\s+\\w+)*\\s+\\1\\b", "", words, word(209), "1263:13:w11m7z"],
    ["<(\\w+) x>(?:[^<]|<(?!\\/\\1>))*<\\/\\1>", "", tags, "</li>", "32:1493:li"],
]) {
    const pattern = new RegExp(source, flags);
    shouldBe(show(pattern.exec(subject)), null, source);
    shouldBe(show(pattern.exec(subject + "\u0101")), null, source + " in 16 bits");
    shouldBe(show(pattern.exec(subject + partner)), expected, source + " with a partner");
    shouldBe(show(pattern.exec(subject + partner + " \u0101")), expected, source + " with a partner in 16 bits");
}

// Emphasis that is never closed sends the table to rest. Then comes a long word, where it has the answers: one of them ends the rest.
const dashes = "*-".repeat(265);
for (const [source, subject, expected] of [
    ["(\\*)(?:.)+?\\1!|(\\w)\\w*\\w*\\w*\\2#", dashes + " abcdefghijklmnopqrstuvwxyz ", "558:5:-,x"],
    // The JIT counts the turns of this one.
    ["(\\*)(?:.)+?\\1!|(\\w)(?:\\w\\w|\\w)*\\2#", dashes + " abcdefghijklmnopqr ", "550:5:-,x"],
]) {
    const pattern = new RegExp(source);
    shouldBe(show(pattern.exec(subject + "#")), null, source);
    shouldBe(show(pattern.exec(subject + "xyzx#")), expected, source + " with a match");
}
