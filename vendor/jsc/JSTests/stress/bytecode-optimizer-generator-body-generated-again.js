//@ runDefault("--useBytecodeOptimizer=1", "--useDollarVM=1")
//@ runDefault("--useBytecodeOptimizer=1", "--useDollarVM=1", "--useConcurrentJIT=0", "--jitPolicyScale=0")
//@ runDefault("--useDollarVM=1")
// A generator has the frame slots that its wrapper counted in the first code of its body. When that code goes while the
// generator is suspended, or before it starts, the body is generated again, and the new code has to keep the same
// locals across each suspension. The bytecode optimizer resolves the variables of the functions around the body
// statically, and a variable that is resolved that way needs no register for its scope across the suspension: so the
// second code has to be given the names that the first was given (UnlinkedFunctionExecutable::parentDeclaredNames()).
// Each body below reads a variable of an enclosing function before a suspension and writes it behind the suspension.
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

function makeGenerator() {
    let x = 1;
    return function* () {
        x += yield 1;
        return x;
    };
}

// The second suspension keeps more locals than the first.
function makeWideGenerator() {
    let x = 1;
    return function* () {
        x += yield 1;
        let a = x + 1, b = x + 2, c = x + 3, d = x + 4, e = x + 5;
        yield a;
        return a + b + c + d + e;
    };
}

// A parameter is a variable of the wrapper.
function* parameterGenerator(seed) {
    let a = seed + 1;
    seed = yield a;
    let b = seed + a;
    seed = yield b;
    return seed + a + b;
}

function makeAsyncFunction() {
    let total = 1;
    return async function (pending) {
        total += await pending;
        return total;
    };
}

function makeAsyncArrow() {
    let total = 1;
    return async pending => {
        total += await pending;
        return total;
    };
}

function makeAsyncGenerator() {
    let total = 1;
    return async function* (pending) {
        total += await pending;
        total += yield total;
        return total;
    };
}

let error;
const fail = e => { error = e; };
function pendingCall(make) {
    const call = { result: undefined };
    make()(new Promise(resolve => { call.resolve = resolve; })).then(value => { call.result = value; }, fail);
    return call;
}
function settle() {
    drainMicrotasks();
    if (error)
        throw error;
}

asyncTestStart(1);

// Suspended in the body when the code goes.
const suspended = makeGenerator()();
shouldBe(suspended.next().value, 1);
const wide = makeWideGenerator()();
shouldBe(wide.next().value, 1);
const withParameter = parameterGenerator(10);
shouldBe(withParameter.next().value, 11);
const asyncFunction = pendingCall(makeAsyncFunction);
const asyncArrow = pendingCall(makeAsyncArrow);
let resolveAsyncGenerator;
const asyncGenerator = makeAsyncGenerator()(new Promise(resolve => { resolveAsyncGenerator = resolve; }));
const asyncGeneratorResults = [];
asyncGenerator.next().then(result => { asyncGeneratorResults.push(result); }, fail);

// Made, and not started, when the code goes.
const notStarted = makeGenerator()();
const wideNotStarted = makeWideGenerator()();
settle();

$vm.deleteAllCodeWhenIdle();
setTimeout(() => {
    fullGC();

    let last = suspended.next(5);
    shouldBe(last.value, 6);
    shouldBe(last.done, true);
    shouldBe(wide.next(5).value, 7);
    shouldBe(withParameter.next(5).value, 16);
    shouldBe(notStarted.next().value, 1);
    shouldBe(wideNotStarted.next().value, 1);

    asyncFunction.resolve(5);
    asyncArrow.resolve(6);
    resolveAsyncGenerator(7);
    settle();
    shouldBe(asyncFunction.result, 6);
    shouldBe(asyncArrow.result, 7);
    shouldBe(asyncGeneratorResults.length, 1);
    shouldBe(asyncGeneratorResults[0].value, 8);
    shouldBe(asyncGeneratorResults[0].done, false);

    // The code goes again, with each of them at its next suspension and with two new calls at their first.
    const laterAsyncFunction = pendingCall(makeAsyncFunction);
    const laterAsyncArrow = pendingCall(makeAsyncArrow);
    settle();

    $vm.deleteAllCodeWhenIdle();
    setTimeout(() => {
        fullGC();

        last = wide.next();
        shouldBe(last.value, 7 + 8 + 9 + 10 + 11);
        shouldBe(last.done, true);
        last = withParameter.next(7);
        shouldBe(last.value, 7 + 11 + 16);
        shouldBe(last.done, true);
        last = notStarted.next(5);
        shouldBe(last.value, 6);
        shouldBe(last.done, true);
        shouldBe(wideNotStarted.next(5).value, 7);
        last = wideNotStarted.next();
        shouldBe(last.value, 7 + 8 + 9 + 10 + 11);
        shouldBe(last.done, true);

        laterAsyncFunction.resolve(50);
        laterAsyncArrow.resolve(60);
        asyncGenerator.next(10).then(result => { asyncGeneratorResults.push(result); }, fail);
        settle();
        shouldBe(laterAsyncFunction.result, 51);
        shouldBe(laterAsyncArrow.result, 61);
        shouldBe(asyncGeneratorResults.length, 2);
        shouldBe(asyncGeneratorResults[1].value, 18);
        shouldBe(asyncGeneratorResults[1].done, true);

        asyncTestPassed();
    }, 0);
}, 0);
