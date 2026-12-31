//@ runDefault
// A regular expression that has reached the match limit once does not spend its turns again on every later match. split() with a sticky pattern makes a match at every position, and each of the
// first thirty would reach the limit here.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

const pattern = /(?:(?:x)+)+y/y;
const subject = "x".repeat(60) + "é";
shouldBe(subject.split(pattern).length, 1, "split at every position");
for (let i = 0; i < 100; ++i) {
    pattern.lastIndex = 0;
    shouldBe(pattern.exec("x".repeat(40) + "y" + i)?.[0], "x".repeat(40) + "y", "a match");
    pattern.lastIndex = 0;
    shouldBe(pattern.test("x".repeat(40) + "あ"), false, "no match, 16-bit");
}
