// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + ", expected: " + expected);
}

function shouldBeArray(actual, expected) {
    shouldBe(actual.length, expected.length);
    for (let i = 0; i < expected.length; ++i)
        shouldBe(actual[i], expected[i]);
}

function split(string, separator, limit) {
    return string.split(separator, limit);
}
noInline(split);

function makeRope(a, b, c) {
    return a + b + c;
}
noInline(makeRope);

for (let i = 0; i < testLoopCount; ++i) {
    // Rope subject, with pieces that cross the fibers.
    shouldBeArray(split(makeRope("first-sec", "ond-thi", "rd" + i), "-"), ["first", "second", "third" + i]);
    shouldBeArray(split(makeRope("first-sec", "ond-thi", "rd" + i), "-", 2), ["first", "second"]);

    // Substring subject.
    let base = makeRope("prefix|alpha, beta", ", , g, ", "あい" + i);
    shouldBeArray(split(base.substring(7), ", "), ["alpha", "beta", "", "g", "あい" + i]);
    shouldBeArray(split(base.substring(7), ", ", 4), ["alpha", "beta", "", "g"]);

    // The separator is not found, so the only piece is the whole subject.
    shouldBeArray(split(makeRope("no", "separator", i), "-"), ["noseparator" + i]);
    shouldBeArray(split(makeRope("no", "separator", i), "-", 1), ["noseparator" + i]);
}
