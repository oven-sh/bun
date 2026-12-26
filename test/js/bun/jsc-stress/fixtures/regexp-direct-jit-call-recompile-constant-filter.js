// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function surround(input) {
    return "#" + input + "#";
}
noInline(surround);

function freshSubstring(input) {
    const base = surround(input);
    if (base.charCodeAt(0) !== 0x23)
        throw new Error("bad base");
    return base.slice(1, 1 + input.length);
}
noInline(freshSubstring);

function surroundWith16Bit(input) {
    return "\u0100" + input + "\u0100";
}
noInline(surroundWith16Bit);

function substringOf16BitBase(input) {
    const base = surroundWith16Bit(input);
    if (base.charCodeAt(0) !== 0x100)
        throw new Error("bad base");
    return base.slice(1, 1 + input.length);
}
noInline(substringOf16BitBase);

function concatRope(input) {
    return input.slice(0, 1) + surround(input).slice(2, 1 + input.length);
}
noInline(concatRope);

function unchanged(input) {
    return input;
}

const inputKinds = [unchanged, freshSubstring, substringOf16BitBase, concatRope];

const constantSticky = /(a)b/y;
function testConstantSticky(input) {
    constantSticky.lastIndex = 0;
    return constantSticky.test(input);
}
noInline(testConstantSticky);

for (let i = 0; i < testLoopCount; ++i) {
    const makeInput = inputKinds[i % inputKinds.length];
    shouldBe(testConstantSticky(makeInput("abx")), true, "/(a)b/y.test(\"abx\")");
    shouldBe(RegExp.$1, "a", "/(a)b/y.test(\"abx\") RegExp.$1");
    shouldBe(testConstantSticky(makeInput("xy")), false, "/(a)b/y.test(\"xy\")");
    shouldBe(testConstantSticky(makeInput("ab\u0100")), true, "/(a)b/y.test(\"ab\\u0100\")");
    shouldBe(testConstantSticky(makeInput("\u0100y")), false, "/(a)b/y.test(\"\\u0100y\")");
}
constantSticky.compile("(x)y", "y");
for (let i = 0; i < testLoopCount; ++i) {
    const makeInput = inputKinds[i % inputKinds.length];
    shouldBe(testConstantSticky(makeInput("abx")), false, "/(x)y/y.test(\"abx\")");
    shouldBe(testConstantSticky(makeInput("xy")), true, "/(x)y/y.test(\"xy\")");
    shouldBe(RegExp.$1, "x", "/(x)y/y.test(\"xy\") RegExp.$1");
    shouldBe(constantSticky.lastIndex, 2, "/(x)y/y.test(\"xy\") lastIndex");
    shouldBe(testConstantSticky(makeInput("xy\u0100")), true, "/(x)y/y.test(\"xy\\u0100\")");
    shouldBe(testConstantSticky(makeInput("\u0100b")), false, "/(x)y/y.test(\"\\u0100b\")");
}
