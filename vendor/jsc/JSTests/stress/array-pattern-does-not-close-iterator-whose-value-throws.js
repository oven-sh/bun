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

let returns = 0;
const failure = new Error("value");
const iterable = {
    [Symbol.iterator]() {
        return {
            next() { return { done: false, get value() { throw failure; } }; },
            return() { ++returns; return {}; },
        };
    },
};
const doneThrows = {
    [Symbol.iterator]() {
        return {
            next() { return { get done() { throw failure; } }; },
            return() { ++returns; return {}; },
        };
    },
};
const closed = {
    [Symbol.iterator]() {
        return {
            next() { return { done: false, value: undefined }; },
            return() { ++returns; return {}; },
        };
    },
};
const object = {};
function fail() { throw failure; }

const patterns = [
    from => { const [{ a }] = from; },
    from => { const [a = fail()] = from; },
    from => { const [...[{ a }]] = from; },
    from => { [object.a] = from; },
    from => { [...object.a] = from; },
    from => { let a; [a = fail()] = from; },
    from => { (([{ a }]) => a)(from); },
];

function caught(pattern, from) {
    try {
        pattern(from);
    } catch (error) {
        return error;
    }
}

for (let i = 0; i < testLoopCount; ++i) {
    for (const pattern of patterns) {
        shouldBe(caught(pattern, iterable), failure);
        shouldBe(caught(pattern, doneThrows), failure);
    }
}
shouldBe(returns, 0);

shouldBe(caught(patterns[0], closed) instanceof TypeError, true);
shouldBe(caught(patterns[1], closed), failure);
shouldBe(returns, 2);
