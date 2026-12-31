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

const asyncFunction = eval("(async function (a) { let x = a" + "*a".repeat(200000) + "; await 0; return x; })");

for (let i = 0; i < 2; ++i) {
    let error;
    let value;
    asyncFunction(1).then(result => { value = result; }, reason => { error = reason; });
    drainMicrotasks();
    shouldBe(value === 1 || error instanceof RangeError, true);
}
