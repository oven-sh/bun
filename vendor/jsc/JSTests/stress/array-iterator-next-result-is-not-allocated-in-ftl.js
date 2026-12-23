//@ skip if not $jitTests
//@ runDefault("--useConcurrentJIT=0", "--useConcurrentGC=0", "--thresholdForJITAfterWarmUp=10", "--thresholdForOptimizeAfterWarmUp=100", "--thresholdForFTLOptimizeAfterWarmUp=1000")

// The FTL inlines %ArrayIteratorPrototype%.next into a for-of and sinks the iterator and the { value, done } object of
// each step, so a step over values or keys allocates nothing. (A step over entries() still makes its pair.) Each loop
// below runs in a function that is called once: optimized code is entered at the loop (OSR entry), with the for-of
// inlined into it. $vm.heapTotalBytesAllocated() is what the heap has counted as allocated so far.

const length = 64;
const outerCount = 2 * testLoopCount;
const steps = outerCount * (length + 1);

// A result object is 32 bytes. The steps before the FTL's code is entered allocate, and some loops allocate an iterator
// for each for-of. Both together stay under 2 bytes per step.
const bytesPerStepLimit = 4;

function bytesPerStepOf(run, expected) {
    const before = $vm.heapTotalBytesAllocated();
    const result = run();
    const after = $vm.heapTotalBytesAllocated();
    if (result !== expected)
        throw new Error(`bad value: ${result}, expected: ${expected}`);
    return (after - before) / steps;
}

function filled(view) {
    for (let i = 0; i < length; ++i)
        view[i] = i;
    return view;
}

const sum = length * (length - 1) / 2;
const shapes = {
    "a Uint32Array": ["for (const value of iterable) sum += value;", "sumOf", () => filled(new Uint32Array(length))],
    "a Float64Array": ["for (const value of iterable) sum += value;", "sumOf", () => filled(new Float64Array(length))],
    "the keys of a Uint8Array": ["for (const key of iterable.keys()) sum += key;", "sumOf", () => filled(new Uint8Array(length))],
    "the values of an array-like": ["for (const value of Array.prototype.values.call(iterable)) sum += value;", "sumOf", () => filled({ length })],
    "a Uint16Array, through a call": ["for (const value of iterable) sum += value;", "throughOneCall", () => filled(new Uint16Array(length))],
    "an Int32Array, through two calls": ["for (const value of iterable) sum += value;", "throughTwoCalls", () => filled(new Int32Array(length))],
};

function check(when) {
    for (const [name, [loop, callee, makeIterable]] of Object.entries(shapes)) {
        // Functions of its own for each shape, so that each has its own profile and its own loop to enter.
        const run = new Function(`
            function sumOf(iterable) { let sum = 0; ${loop} return sum; }
            function throughOneCall(iterable) { return sumOf(iterable); }
            function throughTwoCalls(iterable) { return throughOneCall(iterable); }
            return function (iterable, outerCount) {
                let total = 0;
                for (let i = 0; i < outerCount; ++i)
                    total += ${callee}(iterable);
                return total;
            };
        `)();
        const iterable = makeIterable();
        const bytesPerStep = bytesPerStepOf(() => run(iterable, outerCount), sum * outerCount);
        if ($vm.useFTLJIT() && bytesPerStep > bytesPerStepLimit)
            throw new Error(`for-of over ${name} allocated ${bytesPerStep.toFixed(2)} bytes per step ${when}`);
    }
}

check("before an iterator was stepped past its end by hand");

// next() has now returned from its path for an iterator that is already exhausted.
const exhausted = new Uint8Array(1).values();
exhausted.next();
exhausted.next();
if (exhausted.next().done !== true)
    throw new Error("bad value");

check("after an iterator was stepped past its end by hand");
