//@ runDefault("--useConcurrentJIT=0")

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

function answer(read) {
    try {
        return String(read());
    } catch (error) {
        return error.name;
    }
}

const global = globalThis;
const makers = {
    data(name) { global[name] = 1; },
    getter(name) { Object.defineProperty(global, name, { get() { return 1; }, configurable: true }); },
    prototype(name) { Object.prototype[name] = 1; },
};
const readers = {
    thrown: name => (0, eval)(`(function () { return ${name}; })`),
    caught: name => (0, eval)(`(function () { try { return ${name}; } catch (error) { return error.name; } })`),
    inlined: name => (0, eval)(`(function (read) { return function () { let result; for (let i = 0; i < 3; ++i) result = read(); return result; }; })(function () { return ${name}; })`),
};

let count = 0;
for (const maker in makers) {
    for (const reader in readers) {
        for (const reads of [60, 1000, testLoopCount]) {
            const name = `deleted${count++}`;
            const message = `${maker} ${reader} ${reads}`;
            const read = readers[reader](name);
            const test = (0, eval)(`(function () { return typeof ${name}; })`);
            makers[maker](name);
            for (let i = 0; i < reads; ++i) {
                shouldBe(answer(read), "1", message);
                shouldBe(test(), "number", message);
            }
            delete global[name];
            delete Object.prototype[name];
            for (let i = 0; i < 2000; ++i) {
                shouldBe(answer(read), "ReferenceError", message);
                shouldBe(test(), "undefined", message);
            }
            global[name] = undefined;
            for (let i = 0; i < 2000; ++i)
                shouldBe(answer(read), "undefined", message);
            global[name] = 2;
            shouldBe(answer(read), "2", message);
        }
    }
}

{
    let self = 0;
    Object.defineProperty(global, "selfDeleting", { get() { if (++self > 20000) { delete global.selfDeleting; return undefined; } return 1; }, configurable: true });
    const read = (0, eval)("(function () { return selfDeleting; })");
    for (let i = 0; i < 20000; ++i)
        shouldBe(answer(read), "1", "selfDeleting");
    shouldBe(answer(read), "undefined", "selfDeleting, the last");
    shouldBe(answer(read), "ReferenceError", "selfDeleting, gone");
}

{
    Object.defineProperty(global, "shadowed", { get() { return 1; }, configurable: true });
    const read = (0, eval)("(function () { return shadowed; })");
    const readInWith = (0, eval)("(function (scope) { with (scope) { return shadowed; } })");
    for (let i = 0; i < 20000; ++i) {
        shouldBe(answer(read), "1", "shadowed");
        shouldBe(answer(() => readInWith({ shadowed: 3 })), "3", "shadowed in with");
        shouldBe(answer(() => readInWith({})), "1", "not shadowed in with");
    }
    delete global.shadowed;
    for (let i = 0; i < 2000; ++i) {
        shouldBe(answer(read), "ReferenceError", "shadowed, gone");
        shouldBe(answer(() => readInWith({ shadowed: 3 })), "3", "shadowed in with, gone");
        shouldBe(answer(() => readInWith({})), "ReferenceError", "not shadowed in with, gone");
    }
    loadString("let shadowed = 5;");
    for (let i = 0; i < 2000; ++i)
        shouldBe(answer(read), "5", "shadowed by let");
}
