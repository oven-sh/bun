// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function testString(regExp, input) {
    return regExp.test(input);
}
noInline(testString);

function searchString(input, regExp) {
    return input.search(regExp);
}
noInline(searchString);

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

function churn() {
    const strings = [];
    for (let i = 0; i < 200; ++i)
        strings.push(surround("garbage" + i));
    return strings.length;
}
noInline(churn);

function makeGlobalObjectOld() {
    edenGC();
}

function collectInputUnlessBarrierRan() {
    edenGC();
    churn();
}

const testRegExp = new RegExp("b(\\d)");
const searchRegExp = new RegExp("b(\\d)y");

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(testString(testRegExp, freshSubstring("ab" + (i % 10))), true, "warm-up test");
    shouldBe(searchString(freshSubstring("xxb" + (i % 10) + "y"), searchRegExp), 2, "warm-up search");
}

for (let i = 0; i < 20; ++i) {
    const digit = String(i % 10);

    makeGlobalObjectOld();
    shouldBe(searchString(freshSubstring("xxb" + digit + "y"), searchRegExp), 2, "search after GC");
    collectInputUnlessBarrierRan();
    shouldBe(RegExp.input, "xxb" + digit + "y", "search RegExp.input");
    shouldBe(RegExp.lastMatch, "b" + digit + "y", "search RegExp.lastMatch");
    shouldBe(RegExp.$1, digit, "search RegExp.$1");

    makeGlobalObjectOld();
    shouldBe(testString(testRegExp, freshSubstring("ab" + digit)), true, "test after GC");
    collectInputUnlessBarrierRan();
    shouldBe(RegExp.input, "ab" + digit, "test RegExp.input");
    shouldBe(RegExp.leftContext, "a", "test RegExp.leftContext");
    shouldBe(RegExp.$1, digit, "test RegExp.$1");
}
