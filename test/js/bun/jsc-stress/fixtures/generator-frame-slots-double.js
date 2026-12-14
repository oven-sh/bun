// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected ${String(expected)}`);
}

// 1. Hot double loop across yields + int32/double mix + non-number OSR exit.
function* doubleLoop(initial, count, flipToObject) {
    let a = initial;
    let b = initial + 0.5;
    for (let i = 0; i < count; ++i) {
        yield i;
        if (flipToObject && i === count - 2) {
            a = "not-a-number";
            b = { x: 1 };
        } else if (typeof a === "number") {
            a += 1.25;
            b += 2.5;
        }
    }
    return [a, b];
}

for (let i = 0; i < testLoopCount; ++i) {
    let gen = doubleLoop((i & 1) ? 1.5 : 2, 4, false);
    let step;
    while (!(step = gen.next()).done) { }
    let base = (i & 1) ? 1.5 : 2;
    shouldBe(step.value[0], base + 5);
    shouldBe(step.value[1], base + 0.5 + 10);
}
{
    let gen = doubleLoop(1.5, 4, true);
    let step;
    while (!(step = gen.next()).done) { }
    shouldBe(step.value[0], "not-a-number");
    shouldBe(step.value[1].x, 1);
}

// 2. Impure NaN saved into a double-speculated generator frame slot must be purified.
const u32 = new Uint32Array(2);
const f64 = new Float64Array(u32.buffer);
u32[0] = 0xdeadbeef;
u32[1] = 0xfff80001;

function* impureNaNGen(arr, idx, useImpure) {
    let d = useImpure ? arr[idx] : 1.5;
    yield 0;
    let saved = d;
    yield 1;
    return [d, saved, typeof saved];
}

for (let i = 0; i < testLoopCount; ++i) {
    let gen = impureNaNGen(f64, 0, i === testLoopCount - 1);
    shouldBe(gen.next().value, 0);
    shouldBe(gen.next().value, 1);
    let res = gen.next().value;
    if (i === testLoopCount - 1) {
        shouldBe(Number.isNaN(res[0]), true);
        shouldBe(Number.isNaN(res[1]), true);
        shouldBe(res[2], "number");
    } else {
        shouldBe(res[0], 1.5);
        shouldBe(res[1], 1.5);
        shouldBe(res[2], "number");
    }
}

// 3. Phi merging double GetInternalField with constant/computed double across branches.
function* phiDoubleGen(flag, x) {
    let acc = x + 0.5;
    for (let i = 0; i < 3; ++i) {
        yield acc;
        if (flag)
            acc = acc + 1.5;
        else
            acc = 3.25;
    }
    return acc;
}

for (let i = 0; i < testLoopCount; ++i) {
    let flag = (i & 1) === 0;
    let gen = phiDoubleGen(flag, 2.0);
    let step;
    while (!(step = gen.next()).done) { }
    shouldBe(step.value, flag ? 7.0 : 3.25);
}

// 4. Async function with double locals and OSR exit on non-number.
async function doubleAsync(initial, flipToString) {
    let x = initial;
    let y = initial * 1.5;
    for (let i = 0; i < 3; ++i) {
        await i;
        if (flipToString && i === 1)
            x = "str";
        else if (typeof x === "number") {
            x += 0.5;
            y += 0.25;
        }
    }
    return [x, y];
}

let asyncResults = [];
for (let i = 0; i < testLoopCount; ++i)
    doubleAsync(1.5, i === testLoopCount - 1).then((v) => asyncResults.push(v));
drainMicrotasks();

shouldBe(asyncResults.length, testLoopCount);
for (let i = 0; i < testLoopCount - 1; ++i) {
    shouldBe(asyncResults[i][0], 3.0);
    shouldBe(asyncResults[i][1], 3.0);
}
shouldBe(asyncResults[testLoopCount - 1][0], "str");
shouldBe(asyncResults[testLoopCount - 1][1], 2.5);
