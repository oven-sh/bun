// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

function* generator(x) {
    let a = x + 1;
    let b = { value: x };
    let c = [x, a];
    yield a;
    yield b.value + c[1];
    return a + b.value + c.length;
}

function driveGenerator(x) {
    let iterator = generator(x);
    let first = iterator.next().value;
    let second = iterator.next().value;
    let third = iterator.next().value;
    return first + second + third;
}
noInline(driveGenerator);

async function asyncFunction(x) {
    let a = x * 2;
    let b = { value: a };
    if (x < 0)
        await null;
    return a + b.value;
}

function driveAsyncFunction(x) {
    return asyncFunction(x);
}
noInline(driveAsyncFunction);

async function* asyncGenerator(x) {
    let a = x + 3;
    yield a;
    let b = await a;
    yield a + b;
}

async function driveAsyncGenerator(x) {
    let sum = 0;
    for await (let value of asyncGenerator(x))
        sum += value;
    return sum;
}
noInline(driveAsyncGenerator);

function* manyLocalsGenerator(x) {
    let l0 = x, l1 = x + 1, l2 = x + 2, l3 = x + 3, l4 = x + 4, l5 = x + 5, l6 = x + 6, l7 = x + 7;
    let l8 = x + 8, l9 = x + 9, l10 = x + 10, l11 = x + 11, l12 = x + 12, l13 = x + 13, l14 = x + 14, l15 = x + 15;
    yield 0;
    return l0 + l1 + l2 + l3 + l4 + l5 + l6 + l7 + l8 + l9 + l10 + l11 + l12 + l13 + l14 + l15;
}

let escapedIterator;
function escapeIterator(iterator) {
    escapedIterator = iterator;
}
noInline(escapeIterator);

function driveManyLocalsGenerator(x) {
    let iterator = manyLocalsGenerator(x);
    escapeIterator(iterator);
    iterator.next();
    return iterator.next().value;
}
noInline(driveManyLocalsGenerator);

for (let i = 0; i < testLoopCount; ++i) {
    let x = i % 100;
    shouldBe(driveManyLocalsGenerator(x), 16 * x + 120);
}

for (let i = 0; i < testLoopCount; ++i) {
    let x = i % 100;
    shouldBe(driveGenerator(x), (x + 1) + (x + x + 1) + (x + 1 + x + 2));
}
shouldBe(driveGenerator(0.5), 1.5 + 2 + 4);

let results = [];
for (let i = 0; i < testLoopCount; ++i)
    driveAsyncFunction(i % 100).then((value) => results.push(value));
let awaited;
driveAsyncFunction(-7).then((value) => { awaited = value; });

let asyncGeneratorSum = 0;
for (let i = 0; i < testLoopCount; ++i)
    driveAsyncGenerator(i).then((value) => { asyncGeneratorSum += value; });

drainMicrotasks();
shouldBe(results.length, testLoopCount);
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(results[i], (i % 100) * 4);
shouldBe(awaited, -28);
let expectedAsyncGeneratorSum = 0;
for (let i = 0; i < testLoopCount; ++i)
    expectedAsyncGeneratorSum += (i + 3) * 3;
shouldBe(asyncGeneratorSum, expectedAsyncGeneratorSum);
