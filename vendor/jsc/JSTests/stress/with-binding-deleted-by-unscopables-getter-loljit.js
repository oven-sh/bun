//@ runDefault("--useLOLJIT=1")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`Expected ${errorType.name}, got ${String(error)}`);
}

function make() {
    return { x: 1, get [Symbol.unscopables]() { delete this.x; return null; } };
}

function read(object) { with (object) { return x; } }
function typeOf(object) { with (object) { return typeof x; } }
function readInStrictCode(object) { with (object) { return (function () { "use strict"; return x; })(); } }
function readMissing(object) { with (object) { return missing; } }

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(read(make()), undefined);
    shouldBe(typeOf(make()), "undefined");
    shouldThrow(() => readInStrictCode(make()), ReferenceError);
    shouldThrow(() => readMissing({ }), ReferenceError);
    shouldBe(read({ x: 2 }), 2);
}
