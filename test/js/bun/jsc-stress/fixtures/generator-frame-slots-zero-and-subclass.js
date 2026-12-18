// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

function* zeroSlotGenerator() {
    yield 1;
    yield 2;
    return 3;
}

async function* zeroSlotAsyncGenerator() {
    yield 10;
    await 0;
    yield 20;
    return 30;
}

async function zeroSlotAsyncFunction() {
    await 0;
    return 42;
}

function makeZeroSlotGenerator() {
    return function* () {
        yield 4;
        return 5;
    };
}

function makeZeroSlotAsyncGenerator() {
    return async function* () {
        yield 6;
        return 7;
    };
}

function makeStatefulGenerator() {
    return function* (x) {
        let a = x + 1;
        let b = x + 2;
        yield a;
        return a + b;
    };
}

function makeStatefulAsyncGenerator() {
    return async function* (x) {
        let a = x + 1;
        let b = x + 2;
        yield a;
        let c = await b;
        return a + c;
    };
}

let escapedZeroGenerator;
function driveZeroSlotGenerator(shouldEscape) {
    let iterator = zeroSlotGenerator();
    let first = iterator.next().value;
    if (shouldEscape)
        escapedZeroGenerator = iterator;
    let second = iterator.next().value;
    let third = iterator.next().value;
    return first + second + third;
}
noInline(driveZeroSlotGenerator);

function drivePolymorphicZeroSlotGenerator(fn) {
    let iterator = fn();
    return iterator.next().value + iterator.next().value;
}
noInline(drivePolymorphicZeroSlotGenerator);

function drivePolymorphicZeroSlotAsyncGenerator(fn) {
    let iterator = fn();
    return iterator.next().then((first) => iterator.next().then((second) => first.value + second.value));
}
noInline(drivePolymorphicZeroSlotAsyncGenerator);

let GeneratorProto = Object.getPrototypeOf(zeroSlotGenerator.prototype);
let AsyncGeneratorProto = Object.getPrototypeOf(zeroSlotAsyncGenerator.prototype);

function driveSubclassGenerator(fn, x, expectedProto) {
    let iterator = fn(x);
    shouldBe(Object.getPrototypeOf(iterator), expectedProto);
    let first = iterator.next().value;
    let second = iterator.next().value;
    return first + second;
}
noInline(driveSubclassGenerator);

function driveSubclassAsyncGenerator(fn, x, expectedProto) {
    let iterator = fn(x);
    shouldBe(Object.getPrototypeOf(iterator), expectedProto);
    return iterator.next().then((first) => iterator.next().then((second) => first.value + second.value));
}
noInline(driveSubclassAsyncGenerator);

let zeroGenA = makeZeroSlotGenerator();
let zeroGenB = makeZeroSlotGenerator();
let zeroAsyncGenA = makeZeroSlotAsyncGenerator();
let zeroAsyncGenB = makeZeroSlotAsyncGenerator();

let subGen = makeStatefulGenerator();
let subAsyncGen = makeStatefulAsyncGenerator();
let subZeroGen = makeZeroSlotGenerator();
let subZeroAsyncGen = makeZeroSlotAsyncGenerator();

// Warm up multiple callees so DFG/FTL emit CreateGenerator / CreateAsyncGenerator instead of NewInternalFieldObject.
let subGenOther = makeStatefulGenerator();
let subAsyncGenOther = makeStatefulAsyncGenerator();
let subZeroGenOther = makeZeroSlotGenerator();
let subZeroAsyncGenOther = makeZeroSlotAsyncGenerator();
subGenOther.prototype = Object.create(GeneratorProto);
subAsyncGenOther.prototype = Object.create(AsyncGeneratorProto);
subZeroGenOther.prototype = Object.create(GeneratorProto);
subZeroAsyncGenOther.prototype = Object.create(AsyncGeneratorProto);

let asyncErrors = [];
let asyncCount = 0;
function checkAsync(promise, expected) {
    ++asyncCount;
    promise.then((value) => {
        if (value !== expected)
            asyncErrors.push(new Error(`bad async value: ${value}, expected ${expected}`));
        --asyncCount;
    }, (error) => {
        asyncErrors.push(error);
        --asyncCount;
    });
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(driveZeroSlotGenerator(false), 6);
    shouldBe(drivePolymorphicZeroSlotGenerator((i & 1) ? zeroGenA : zeroGenB), 9);

    checkAsync(zeroSlotAsyncFunction(), 42);
    let ag = zeroSlotAsyncGenerator();
    checkAsync(ag.next().then((r1) => ag.next().then((r2) => ag.next().then((r3) => r1.value + r2.value + r3.value))), 60);
    checkAsync(drivePolymorphicZeroSlotAsyncGenerator((i & 1) ? zeroAsyncGenA : zeroAsyncGenB), 13);

    // Mutate .prototype periodically to clear the allocation profile and force operationCreateGenerator / operationCreateAsyncGenerator.
    let proto;
    let fn;
    if (i % 256 === 0) {
        proto = Object.create(GeneratorProto);
        subGen.prototype = proto;
        fn = subGen;
    } else if (i & 1) {
        proto = subGenOther.prototype;
        fn = subGenOther;
    } else {
        proto = subGen.prototype;
        fn = subGen;
    }
    let x = i % 100;
    shouldBe(driveSubclassGenerator(fn, x, proto), (x + 1) + (2 * x + 3));

    let zeroProto;
    let zeroFn;
    if (i % 256 === 0) {
        zeroProto = Object.create(GeneratorProto);
        subZeroGen.prototype = zeroProto;
        zeroFn = subZeroGen;
    } else if (i & 1) {
        zeroProto = subZeroGenOther.prototype;
        zeroFn = subZeroGenOther;
    } else {
        zeroProto = subZeroGen.prototype;
        zeroFn = subZeroGen;
    }
    shouldBe(driveSubclassGenerator(zeroFn, 0, zeroProto), 9);

    let asyncProto;
    let asyncFn;
    if (i % 256 === 0) {
        asyncProto = Object.create(AsyncGeneratorProto);
        subAsyncGen.prototype = asyncProto;
        asyncFn = subAsyncGen;
    } else if (i & 1) {
        asyncProto = subAsyncGenOther.prototype;
        asyncFn = subAsyncGenOther;
    } else {
        asyncProto = subAsyncGen.prototype;
        asyncFn = subAsyncGen;
    }
    checkAsync(driveSubclassAsyncGenerator(asyncFn, x, asyncProto), (x + 1) + (2 * x + 3));

    let asyncZeroProto;
    let asyncZeroFn;
    if (i % 256 === 0) {
        asyncZeroProto = Object.create(AsyncGeneratorProto);
        subZeroAsyncGen.prototype = asyncZeroProto;
        asyncZeroFn = subZeroAsyncGen;
    } else if (i & 1) {
        asyncZeroProto = subZeroAsyncGenOther.prototype;
        asyncZeroFn = subZeroAsyncGenOther;
    } else {
        asyncZeroProto = subZeroAsyncGen.prototype;
        asyncZeroFn = subZeroAsyncGen;
    }
    checkAsync(driveSubclassAsyncGenerator(asyncZeroFn, 0, asyncZeroProto), 13);

    if (i % 256 === 255)
        drainMicrotasks();
}

// Exercise materialization of a zero-slot generator on escape / OSR exit.
shouldBe(driveZeroSlotGenerator(true), 6);
shouldBe(escapedZeroGenerator.next().done, true);

// Exercise fresh closures with no rareData yet on the already-tiered-up CreateGenerator / CreateAsyncGenerator paths.
{
    let freshGen = makeStatefulGenerator();
    let freshProto = Object.create(GeneratorProto);
    freshGen.prototype = freshProto;
    shouldBe(driveSubclassGenerator(freshGen, 7, freshProto), 8 + 17);

    let freshZeroGen = makeZeroSlotGenerator();
    let freshZeroProto = Object.create(GeneratorProto);
    freshZeroGen.prototype = freshZeroProto;
    shouldBe(driveSubclassGenerator(freshZeroGen, 0, freshZeroProto), 9);

    let freshAsyncGen = makeStatefulAsyncGenerator();
    let freshAsyncProto = Object.create(AsyncGeneratorProto);
    freshAsyncGen.prototype = freshAsyncProto;
    checkAsync(driveSubclassAsyncGenerator(freshAsyncGen, 7, freshAsyncProto), 8 + 17);

    let freshZeroAsyncGen = makeZeroSlotAsyncGenerator();
    let freshZeroAsyncProto = Object.create(AsyncGeneratorProto);
    freshZeroAsyncGen.prototype = freshZeroAsyncProto;
    checkAsync(driveSubclassAsyncGenerator(freshZeroAsyncGen, 0, freshZeroAsyncProto), 13);
}

drainMicrotasks();
if (asyncErrors.length)
    throw asyncErrors[0];
shouldBe(asyncCount, 0);
