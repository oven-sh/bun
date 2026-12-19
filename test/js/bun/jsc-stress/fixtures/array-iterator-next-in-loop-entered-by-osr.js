// @bun
//@ runDefault("--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=10", "--thresholdForOptimizeAfterWarmUp=100", "--thresholdForFTLOptimizeAfterWarmUp=1000")

// Each loop below runs in a function that is called once, so optimized code is entered at the loop (OSR entry) with
// the for-of and %ArrayIteratorPrototype%.next inlined into it. The paths of next() that the loop takes late, or
// once, have to give the same results there: the exhausted iterator, the other kinds, and the detached view.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

const outerCount = testLoopCount * 2;

function sumOf(iterable) {
    let sum = 0;
    for (const value of iterable)
        sum += value;
    return sum;
}

function sumInLoop(view) {
    let total = 0;
    for (let i = 0; i < outerCount; ++i)
        total += sumOf(view);
    return total;
}

function exhaustedInLoop(view) {
    let total = 0;
    let doneCount = 0;
    for (let i = 0; i < outerCount; ++i) {
        const iterator = view.values();
        for (let result = iterator.next(); !result.done; result = iterator.next())
            total += result.value;
        if (i >= outerCount - 3) {
            const result = iterator.next();
            if (result.done && result.value === undefined)
                ++doneCount;
        }
    }
    shouldBe(doneCount, 3);
    return total;
}

function kindsInLoop(view) {
    let total = 0;
    for (let i = 0; i < outerCount; ++i) {
        total += sumOf(view);
        if (i >= outerCount - 3) {
            total += sumOf(view.keys());
            for (const [index, value] of view.entries())
                total += index * value;
            const [first, , third] = view;
            total += first + third;
        }
    }
    return total;
}

function sumOfDetachingAt(view, detachAt) {
    let sum = 0;
    let step = 0;
    for (const value of view) {
        sum += value;
        if (++step === detachAt)
            view.buffer.transfer();
    }
    return sum;
}

// The view is detached between two steps of the last for-of, so that next() is what throws.
function detachedInLoop(view) {
    let total = 0;
    let error;
    try {
        for (let i = 0; i < outerCount; ++i)
            total += sumOfDetachingAt(view, i === outerCount - 1 ? 3 : -1);
    } catch (e) {
        error = e;
    }
    shouldBe(error instanceof TypeError, true);
    shouldBe(error.message, "Underlying ArrayBuffer has been detached from the view or out-of-bounds");
    shouldBe(view.length, 0);
    return total;
}

function shrunkInLoop(buffer, view) {
    let total = 0;
    for (let i = 0; i < outerCount; ++i) {
        if (i === outerCount - 2)
            buffer.resize(2);
        total += sumOf(view);
    }
    return total;
}

const elements = [1, 2, 3, 4, 5, 6, 7, 8];
const sum = 36;

shouldBe(sumInLoop(new Uint32Array(elements)), sum * outerCount);
shouldBe(sumInLoop(new Float64Array(elements)), sum * outerCount);
shouldBe(exhaustedInLoop(new Uint8Array(elements)), sum * outerCount);
shouldBe(kindsInLoop(new Int16Array(elements)), sum * outerCount + 3 * (28 + 168 + 4));
shouldBe(detachedInLoop(new Uint32Array(elements)), sum * (outerCount - 1));

const buffer = new ArrayBuffer(8, { maxByteLength: 8 });
const tracking = new Uint8Array(buffer);
tracking.set(elements);
shouldBe(shrunkInLoop(buffer, tracking), sum * (outerCount - 2) + 3 * 2);
