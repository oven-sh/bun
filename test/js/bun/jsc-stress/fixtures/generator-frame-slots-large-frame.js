// @bun
//@ skip if $memoryLimited

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

// Enough live locals that the generator object is larger than the largest MarkedSpace size class,
// so every tier has to allocate it out of line.
const numberOfLocals = 4200;

function makeBody(suspend) {
    let source = "";
    for (let i = 0; i < numberOfLocals; ++i)
        source += `let l${i} = x + ${i};\n`;
    source += `${suspend};\nlet sum = 0;\n`;
    for (let i = 0; i < numberOfLocals; ++i)
        source += `sum += l${i};\n`;
    return source;
}

const generator = eval(`(function* generator(x) {\n${makeBody("yield 0")}return sum;\n})`);
const asyncFunction = eval(`(async function asyncFunction(x) {\n${makeBody("await null")}return sum;\n})`);
const asyncGenerator = eval(`(async function* asyncGenerator(x) {\n${makeBody("yield 0; await null")}yield sum;\n})`);

function expectedSum(x) {
    return numberOfLocals * x + numberOfLocals * (numberOfLocals - 1) / 2;
}

function driveGenerator(x) {
    let iterator = generator(x);
    shouldBe(iterator.next().value, 0);
    return iterator.next().value;
}
noInline(driveGenerator);

function driveAsyncFunction(x) {
    return asyncFunction(x);
}
noInline(driveAsyncFunction);

async function driveAsyncGenerator(x) {
    let iterator = asyncGenerator(x);
    shouldBe((await iterator.next()).value, 0);
    return (await iterator.next()).value;
}
noInline(driveAsyncGenerator);

const iterations = 1000;
let asyncFunctionResults = [];
let asyncGeneratorResults = [];
for (let i = 0; i < iterations; ++i) {
    let x = i % 10;
    shouldBe(driveGenerator(x), expectedSum(x));
    driveAsyncFunction(x).then((value) => asyncFunctionResults.push(value));
    driveAsyncGenerator(x).then((value) => asyncGeneratorResults.push(value));
}
drainMicrotasks();

shouldBe(asyncFunctionResults.length, iterations);
shouldBe(asyncGeneratorResults.length, iterations);
for (let i = 0; i < iterations; ++i) {
    shouldBe(asyncFunctionResults[i], expectedSum(i % 10));
    shouldBe(asyncGeneratorResults[i], expectedSum(i % 10));
}
