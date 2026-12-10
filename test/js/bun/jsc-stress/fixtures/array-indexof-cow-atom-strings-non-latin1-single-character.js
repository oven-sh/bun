function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected: ${expected}`);
}

// Each case uses its own character, because the string of an element is shared by the whole VM.

function method(flag) {
    if (flag) {
        class C { α() { } }
    }
    return ["α"];
}

function staticMethod(flag) {
    if (flag) {
        class C { static β() { } }
    }
    return ["x", "β"];
}

function generatorMethod(flag) {
    if (flag) {
        class C { *γ() { } }
    }
    return ["x", "y", "γ"];
}

function sharedWithAnotherFunction(flag) {
    if (flag) {
        class C { δ() { } }
    }
    return ["δ"];
}

function otherFunction() {
    return ["x", "δ"];
}

function latin1(flag) {
    if (flag) {
        class C { é() { } }
    }
    return ["é"];
}

function indexOf(array, value) {
    return array.indexOf(value);
}
noInline(indexOf);

function test(array, value, expected) {
    shouldBe(array[expected], value);
    shouldBe(array.indexOf(value), expected);
    shouldBe(array.includes(value), true);
    shouldBe(array.lastIndexOf(value), expected);
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(indexOf(array, value), expected);
}

test(method(false), "α", 0);
test(staticMethod(false), "β", 1);
test(generatorMethod(false), "γ", 2);
sharedWithAnotherFunction(false);
test(otherFunction(), "δ", 1);
test(latin1(false), "é", 0);

// The same, where the cache already has a string for the character.
let cached = String.fromCharCode(0x3b5);
function cachedMethod(flag) {
    if (flag) {
        class C { ε() { } }
    }
    return ["ε"];
}
test(cachedMethod(false), "ε", 0);
shouldBe(cached, "ε");

// split("") with a cached string whose StringImpl was last atomized through another JSString.
let shared = String.fromCharCode(0x3b6);
Reflect.has({}, new Error(shared).message);
test("ζη".split(""), "ζ", 0);
function literalAfterSplit() {
    return ["x", "ζ"];
}
test(literalAfterSplit(), "ζ", 1);
shouldBe(shared, "ζ");
