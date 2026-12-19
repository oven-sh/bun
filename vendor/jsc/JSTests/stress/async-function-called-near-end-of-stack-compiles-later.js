function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

let functions = 0;
function makeAsyncFunction(terms) {
    return eval(`(async function (a) { /* ${functions++} */ let x = a${"*a".repeat(terms)}; await 0; return x; })`);
}

function settle(asyncFunction) {
    let outcome;
    try {
        asyncFunction(1).then(value => { outcome = value; }, error => { outcome = error; });
    } catch (error) {
        outcome = error;
    }
    return () => {
        drainMicrotasks();
        return outcome;
    };
}

function settleAtDepth(depth, asyncFunction) {
    if (!depth)
        return asyncFunction ? settle(asyncFunction) : null;
    const result = settleAtDepth(depth - 1, asyncFunction);
    return result;
}

function largestThat(succeeds, size, most) {
    while (size < most && succeeds(size * 2))
        size *= 2;
    let step = size / 2;
    for (let i = 0; i < 3; ++i, step /= 2) {
        if (succeeds(size + step))
            size += step;
    }
    return size;
}

const terms = largestThat(terms => settle(makeAsyncFunction(terms))() === 1, 2000, 256000);
const depth = largestThat(depth => {
    try {
        settleAtDepth(depth);
        return true;
    } catch {
        return false;
    }
}, 1000, 256000);

for (const part of [.2, .4, .6]) {
    const asyncFunction = makeAsyncFunction(terms);
    const outcome = settleAtDepth(Math.floor(depth * part), asyncFunction)();
    shouldBe(outcome === 1 || outcome instanceof RangeError, true);
    shouldBe(settle(asyncFunction)(), 1);
}
