// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

class TestError extends Error { }

function thrower(x) {
    if (x % 3 === 0)
        throw new TestError(String(x));
    return x;
}
noInline(thrower);

async function asyncFunction(x, a = thrower(x), b = { value: a }) {
    let c = a + 1;
    await null;
    return a + b.value + c;
}

const asyncArrow = async (x, a = thrower(x)) => {
    let c = a + 1;
    await null;
    return a + c;
};

class C {
    async method(x, a = thrower(x)) {
        let c = a + 1;
        await null;
        return a + c;
    }
}
const object = new C;

function drive(x) {
    return [asyncFunction(x), asyncArrow(x), object.method(x)];
}
noInline(drive);

let fulfilled = 0;
let rejected = 0;
let failures = [];
for (let i = 0; i < testLoopCount; ++i) {
    let x = i % 100;
    let promises = drive(x);
    let expected = [x * 3 + 1, x * 2 + 1, x * 2 + 1];
    for (let j = 0; j < promises.length; ++j) {
        shouldBe(promises[j] instanceof Promise, true);
        promises[j].then((value) => {
            if (x % 3 === 0 || value !== expected[j])
                failures.push(`${x}, ${j}: fulfilled with ${value}`);
            ++fulfilled;
        }, (error) => {
            if (x % 3 !== 0 || !(error instanceof TestError) || error.message !== String(x))
                failures.push(`${x}, ${j}: rejected with ${error}`);
            ++rejected;
        });
    }
}
drainMicrotasks();

if (failures.length)
    throw new Error(failures.slice(0, 10).join("\n"));

let expectedRejected = 0;
for (let i = 0; i < testLoopCount; ++i) {
    if ((i % 100) % 3 === 0)
        ++expectedRejected;
}
shouldBe(rejected, expectedRejected * 3);
shouldBe(fulfilled, (testLoopCount - expectedRejected) * 3);
