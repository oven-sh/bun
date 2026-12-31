//@ runDefault("--useConcurrentJIT=0")
//@ runDefault("--useConcurrentJIT=0", "--useFTLJIT=0")
//@ runDefault("--jitPolicyScale=0")

// Optimized code that knows a small typed array has its length as a constant. It must not outlive the detaching of the ArrayBuffer, whichever realm made the view, runs the code or detaches.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

const makers = {
    plain: realm => new realm.Int32Array(16),
    "with the prototype of another realm": realm => Object.setPrototypeOf(new realm.Int32Array(16), createGlobalObject().Int32Array.prototype),
    "with a constructor of another realm as new.target": realm => Reflect.construct(Int32Array, [16], realm.Function("return class extends Int32Array { }")()),
    "with a null prototype": realm => Object.setPrototypeOf(new realm.Int32Array(16), null),
    subclass: realm => new (realm.Function("return class extends Int32Array { }")())(16),
};
const bufferOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int32Array.prototype), "buffer").get;
const detachers = {
    transfer: (realm, buffer) => realm.ArrayBuffer.prototype.transfer.call(buffer),
    transferToFixedLength: (realm, buffer) => realm.ArrayBuffer.prototype.transferToFixedLength.call(buffer),
    native: (realm, buffer) => transferArrayBuffer(buffer),
};
const readers = {
    sum: "let sum = 0; for (let i = 0; i < 16; ++i) sum += view[i] === undefined ? 100 : view[i]; return sum;",
    length: "return lengthOf.call(view);",
    index: "return view[3] === undefined ? 1 : 0;",
    write: "view[2] = 5; return view[2] === undefined ? 1 : 0;",
};
const after = { sum: 1600, length: 0, index: 1, write: 1 };

// Every maker meets every reader. The detachers, and whether the code itself detaches, take turns.
let turn = 0;
for (const [made, make] of Object.entries(makers)) {
    for (const [read, text] of Object.entries(readers)) {
        const [by, detach] = Object.entries(detachers)[turn % 3];
        const inside = turn % 8 >= 4;
        ++turn;
        const realms = [createGlobalObject(), createGlobalObject(), createGlobalObject()];
        const view = make(realms[0]);
        let done = false;
        const stop = () => { done = true; detach(realms[2], bufferOf.call(view)); };
        const hot = realms[1].Function("view", "stop", `
            const lengthOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int32Array.prototype), "length").get;
            return function (last) { if (last) stop(); ${text} };`)(view, stop);
        for (let i = 0; i < testLoopCount / 5; ++i)
            hot(false);
        if (!inside)
            stop();
        shouldBe(hot(inside), after[read], `${made}, ${by}, ${read}, detached ${inside ? "inside" : "outside"}`);
        shouldBe(done, true, "detached");
        for (let i = 0; i < testLoopCount / 50; ++i)
            shouldBe(hot(false), after[read], `${made}, ${by}, ${read}, later`);
    }
}

// Detaching the ArrayBuffer of another typed array leaves the code as it is.
{
    // Other optimizations watch the first detaching in a realm.
    new Float64Array(16).buffer.transfer();
    const table = new Float64Array(16).fill(2);
    const sum = function () {
        let result = 0;
        for (let i = 0; i < table.length; ++i)
            result += table[i];
        return result;
    };
    noInline(sum);
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(sum(), 32, "sum");
    const compiles = numberOfDFGCompiles(sum);
    for (let i = 0; i < 10; ++i) {
        const other = new Float64Array(16);
        other.buffer.transfer();
        shouldBe(other.length, 0, "the length of the other");
        for (let j = 0; j < testLoopCount / 100; ++j)
            shouldBe(sum(), 32, "sum after another was detached");
    }
    // The first one may still have been under way.
    shouldBe(numberOfDFGCompiles(sum) <= Math.max(compiles, 1), true, "sum is not compiled again");
}

// Typed arrays that code knows come and go, also at the same address.
for (let round = 0; round < 12; ++round) {
    for (let i = 0; i < 5; ++i) {
        const [view, hot] = new Function("const view = new Int32Array(16); return [view, function () { return view.length; }];")();
        for (let j = 0; j < testLoopCount / 20; ++j)
            shouldBe(hot(), 16, "length");
        if (i & 1) {
            view.buffer.transfer();
            shouldBe(hot(), 0, "length after detaching");
        }
    }
    if (round % 3 === 0)
        gc();
}

// The program asks for the ArrayBuffer between two reads of the same turn: the bytes move, and both reads find them.
{
    const view = new Int32Array(16);
    let buffer;
    const turn = function (value, ask) {
        view[1] = value;
        const before = view[1];
        if (ask)
            buffer = view.buffer;
        view[1] = value + 1;
        return before + view[1] + view.length;
    };
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(turn(i, false), 2 * i + 17, "turn");
    shouldBe(turn(5, true), 27, "the turn that asks");
    shouldBe(new Int32Array(buffer)[1], 6, "the bytes of the ArrayBuffer");
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(turn(i, false), 2 * i + 17, "turn after .buffer");
    shouldBe(new Int32Array(buffer)[1], testLoopCount, "the bytes of the ArrayBuffer later");
}
