// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldBeResult(result, value, done) {
    shouldBe(typeof result, "object");
    shouldBe(Object.getPrototypeOf(result), Object.prototype);
    shouldBe(Object.keys(result).join(), "value,done");
    shouldBe(result.value, value);
    shouldBe(result.done, done);
}

function shouldThrowDetached(func) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof TypeError))
        throw new Error(`bad error: ${String(error)}`);
    shouldBe(error.message, "Underlying ArrayBuffer has been detached from the view or out-of-bounds");
}

const next = Object.getPrototypeOf([][Symbol.iterator]()).next;

// An exhausted iterator does not look at its typed array again, so a view that is detached later does not throw.
function exhaustedThenDetached() {
    const view = new Uint8Array([1, 2]);
    const iterator = view.values();
    shouldBeResult(iterator.next(), 1, false);
    shouldBeResult(iterator.next(), 2, false);
    shouldBeResult(iterator.next(), undefined, true);
    view.buffer.transfer();
    shouldBe(view.length, 0);
    shouldBeResult(iterator.next(), undefined, true);
    shouldBeResult(next.call(iterator), undefined, true);
}
noInline(exhaustedThenDetached);

// A view that is detached between two steps throws, and the iterator stays where it was.
function detachedBetweenSteps(method) {
    const view = new Uint16Array([1, 2, 3]);
    const iterator = view[method]();
    shouldBe(iterator.next().done, false);
    view.buffer.transfer();
    shouldThrowDetached(() => iterator.next());
    shouldThrowDetached(() => iterator.next());
}
noInline(detachedBetweenSteps);

// A view that is detached before the first step throws.
function detachedBeforeFirstStep() {
    const view = new Float64Array(4);
    const iterator = view.values();
    view.buffer.transfer();
    shouldThrowDetached(() => iterator.next());
    shouldThrowDetached(() => {
        for (const value of view)
            throw new Error(`bad value: ${value}`);
    });
}
noInline(detachedBeforeFirstStep);

// A view of a fixed length that the buffer no longer covers is out of bounds: it throws, until the buffer grows again.
function outOfBoundsBetweenSteps() {
    const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
    const view = new Uint8Array(buffer, 4, 4);
    view.set([1, 2, 3, 4]);
    const iterator = view.values();
    shouldBeResult(iterator.next(), 1, false);
    buffer.resize(6);
    shouldThrowDetached(() => iterator.next());
    buffer.resize(8);
    shouldBeResult(iterator.next(), 2, false);
    shouldBeResult(iterator.next(), 0, false);
    shouldBeResult(iterator.next(), 0, false);
    shouldBeResult(iterator.next(), undefined, true);
    buffer.resize(0);
    shouldBeResult(iterator.next(), undefined, true);
}
noInline(outOfBoundsBetweenSteps);

// A view that tracks the length of its buffer reads the length again at every step.
function lengthTrackingView() {
    const buffer = new ArrayBuffer(2, { maxByteLength: 8 });
    const view = new Uint8Array(buffer);
    view.set([1, 2]);
    const iterator = view.values();
    shouldBeResult(iterator.next(), 1, false);
    buffer.resize(4);
    view.set([3, 4], 2);
    shouldBeResult(iterator.next(), 2, false);
    shouldBeResult(iterator.next(), 3, false);
    buffer.resize(3);
    shouldBeResult(iterator.next(), undefined, true);
    buffer.resize(8);
    shouldBeResult(iterator.next(), undefined, true);
}
noInline(lengthTrackingView);

// An array-like whose length getter exhausts the iterator during the step: that step still returns a value.
function reentrantLength() {
    let iterator;
    let calls = 0;
    const arrayLike = {
        get length() {
            if (++calls === 2) {
                while (!iterator.next().done);
            }
            return 3;
        },
        0: "a",
        1: "b",
        2: "c",
    };
    iterator = Array.prototype.values.call(arrayLike);
    shouldBeResult(iterator.next(), "a", false);
    shouldBeResult(iterator.next(), "b", false);
    shouldBeResult(iterator.next(), undefined, true);
}
noInline(reentrantLength);

function kinds() {
    const view = new Int32Array([7, 8]);
    const keys = view.keys();
    shouldBeResult(keys.next(), 0, false);
    shouldBeResult(keys.next(), 1, false);
    shouldBeResult(keys.next(), undefined, true);
    shouldBeResult(keys.next(), undefined, true);

    const entries = view.entries();
    let entry = entries.next();
    shouldBe(entry.done, false);
    shouldBe(entry.value.join(), "0,7");
    entry = entries.next();
    shouldBe(entry.done, false);
    shouldBe(entry.value.join(), "1,8");
    shouldBeResult(entries.next(), undefined, true);

    const arrayLike = Array.prototype.values.call({ length: 2, 0: "x", 1: "y" });
    shouldBeResult(arrayLike.next(), "x", false);
    shouldBeResult(arrayLike.next(), "y", false);
    shouldBeResult(arrayLike.next(), undefined, true);
    shouldBeResult(arrayLike.next(), undefined, true);

    let sum = 0;
    for (const value of view)
        sum += value;
    shouldBe(sum, 15);
    shouldBe([...view.entries()].join(";"), "0,7;1,8");
    const [first, second, third] = view;
    shouldBe(first, 7);
    shouldBe(second, 8);
    shouldBe(third, undefined);
}
noInline(kinds);

function notAnIterator() {
    for (const value of [undefined, null, 1, {}, [], new Uint8Array(1), new Map().values()]) {
        let error;
        try {
            next.call(value);
        } catch (e) {
            error = e;
        }
        shouldBe(error instanceof TypeError, true);
        shouldBe(error.message, "%ArrayIteratorPrototype%.next requires that |this| be an Array Iterator instance");
    }
}
noInline(notAnIterator);

for (let i = 0; i < testLoopCount / 4; ++i) {
    exhaustedThenDetached();
    detachedBetweenSteps("values");
    detachedBetweenSteps("keys");
    detachedBetweenSteps("entries");
    detachedBeforeFirstStep();
    reentrantLength();
    kinds();
    notAnIterator();

    // A resizable buffer is slow to make.
    if (!(i % 16)) {
        outOfBoundsBetweenSteps();
        lengthTrackingView();
    }
}
