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

class Base { }
const bound = Base.bind();
let throws = false;
const proxy = new Proxy({}, {
    getPrototypeOf() {
        if (throws)
            throw 1;
        return Base.prototype;
    }
});

function test(value) {
    let result;
    try {
        result = value instanceof bound;
    } catch { }
    return result;
}
noInline(test);

for (let i = 0; i < 1e5; ++i) {
    throws = i % 16 === 5;
    shouldBe(test(i % 3 ? {} : proxy), i % 3 ? false : throws ? undefined : true);
}
