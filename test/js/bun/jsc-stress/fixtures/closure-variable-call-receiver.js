// @bun

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`Expected ${errorType.name} but got ${error}`);
}

function test() {
    let leaked;
    let constructor = { [Symbol.species]: function (receiver) { leaked = receiver; return /a/g; } };
    let flags = "g";
    let lastIndex = 0;
    let matchAll = RegExp.prototype[Symbol.matchAll];
    function capture() { return [constructor, flags, lastIndex, matchAll]; }
    capture();

    shouldThrow(() => matchAll("a"), TypeError);
    if (leaked !== undefined)
        throw new Error("The lexical environment was exposed as the receiver");
}
test();
