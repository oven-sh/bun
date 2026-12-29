// This file has no `// @bun` line. Behind that line Bun loads a file as a module, a module is strict code, and a
// `with` statement is a SyntaxError there. Without it Bun runs a file that has a `with` statement as CommonJS, which
// is sloppy code. The rest is upstream's file. It checks what WebKit/WebKit@07363e6a2d must leave as it was: a
// function that a `with` statement finds is called with the object as `this`, and a function that a variable names
// with undefined, which a sloppy function sees as the global object.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`Expected ${expected} but got ${actual}`);
}

var object = { getThis() { return this; } };

with (object)
    shouldBe(getThis(), object);

function inner() {
    with (object)
        return (() => getThis())();
}
shouldBe(inner(), object);

function sloppyThis() { return this; }
function strictThis() { "use strict"; return this; }
let lexicalSloppy = sloppyThis;
let lexicalStrict = strictThis;
shouldBe(sloppyThis(), globalThis);
shouldBe(strictThis(), undefined);
shouldBe(lexicalSloppy(), globalThis);
shouldBe(lexicalStrict(), undefined);

function closures() {
    let sloppy = sloppyThis;
    let strict = strictThis;
    return () => [sloppy(), strict()];
}
let [sloppyResult, strictResult] = closures()();
shouldBe(sloppyResult, globalThis);
shouldBe(strictResult, undefined);
