// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error("bad value " + message + ": " + actual + " expected: " + expected);
}

let charCodeAtFunction = String.prototype.charCodeAt;
let codePointAtFunction = String.prototype.codePointAt;

function charCodeAt(thisValue, index) {
    return charCodeAtFunction.call(thisValue, index);
}
noInline(charCodeAt);

function codePointAt(thisValue, index) {
    return codePointAtFunction.call(thisValue, index);
}
noInline(codePointAt);

let string = "abcdefghijklmnop".repeat(4);
for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(charCodeAt(string.slice(1, 9), 2), 100, "charCodeAt substring");
    shouldBe(codePointAt(string.slice(1, 9), 2), 100, "codePointAt substring");
    shouldBe(charCodeAt(string, 3), 100, "charCodeAt");
    shouldBe(codePointAt(string, 3), 100, "codePointAt");
}

let object = { toString() { return "xyz"; } };
shouldBe(charCodeAt(object, 1), 121, "charCodeAt object");
shouldBe(codePointAt(object, 1), 121, "codePointAt object");
shouldBe(charCodeAt(12345, 1), 50, "charCodeAt number");
shouldBe(codePointAt(12345, 1), 50, "codePointAt number");
shouldBe(charCodeAt(new String("hello"), 1), 101, "charCodeAt String object");
shouldBe(codePointAt(new String("hello"), 1), 101, "codePointAt String object");
