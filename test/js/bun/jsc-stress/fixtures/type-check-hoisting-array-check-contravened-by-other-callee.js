// @bun
//@ defaultNoEagerRun
//@ requireOptions("--useConcurrentJIT=false")
// The line above is Bun's. The file asks how often a function was optimized again, and that depends on when a
// concurrent compile ends: on a slow machine one more exit is taken before the code that the file expects is there.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

class Rows extends Array {
    get(i) { return this[i]; }
}

class Wrapper {
    constructor(data) { this.data = data; }
    get(i) { return this.data[i]; }
}

function sum(receivers, n) {
    let s = 0;
    for (let k = 0; k < n; ++k) {
        let receiver = receivers[k & 1];
        s += receiver.get(k & 7);
    }
    return s;
}
noInline(sum);

let rows = new Rows();
let plain = [];
for (let i = 0; i < 8; ++i) {
    rows.push({ });
    plain.push(i);
}
for (let i = 0; i < 8; ++i)
    rows[i] = i;
let receivers = [rows, new Wrapper(plain)];

// sum() makes a polymorphic call receiver.get(...) where receiver is either Rows (an Array
// subclass whose get() checks CheckArray(Contiguous) on `this`) or Wrapper (a plain object).
// TypeCheckHoistingPhase must not hoist Rows.prototype.get's CheckArray onto the shared
// SetLocal for `receiver`, or Wrapper receivers will repeatedly OSR-exit and trigger reoptimization.
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(sum(receivers, 64), 224);
shouldBe(reoptimizationRetryCount(sum), 0);

// Fixed vs resizable TypedArray subclasses: structureWouldPassArrayModeFiltering must
// distinguish resizable views from fixed views.
class FixedI32 extends Int32Array {
    get(i) { return this[i]; }
}
class ResizableI32 extends Int32Array {
    get(i) { return this[i]; }
}

function sumTypedArrays(views, n) {
    let s = 0;
    for (let k = 0; k < n; ++k) {
        let view = views[k & 1];
        s += view.get(k & 7);
    }
    return s;
}
noInline(sumTypedArrays);

let fixedView = new FixedI32(8);
let rab = new ArrayBuffer(32, { maxByteLength: 64 });
let resizableView = new ResizableI32(rab);
for (let i = 0; i < 8; ++i) {
    fixedView[i] = i;
    resizableView[i] = i;
}
let views = [fixedView, resizableView];
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(sumTypedArrays(views, 64), 224);
shouldBe(reoptimizationRetryCount(sumTypedArrays), 0);

// MatchStructure (`in` / `instanceof`) on SetLocal source and on parameters.
function sumMatchIn(receivers, n) {
    let s = 0;
    for (let k = 0; k < n; ++k) {
        let receiver = receivers[k & 1];
        if (!("data" in receiver))
            s += receiver[k & 7];
    }
    return s;
}
noInline(sumMatchIn);

function readMatchInParam(receiver, i) {
    if (!("data" in receiver))
        return receiver[i] + receiver[i ^ 1];
    return 0;
}
noInline(readMatchInParam);

function readMatchInstanceofParam(receiver, i) {
    if (receiver instanceof Rows)
        return receiver[i] + receiver[i ^ 1] + receiver[i ^ 2];
    return 0;
}
noInline(readMatchInstanceofParam);

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(sumMatchIn(receivers, 16), 24);
    shouldBe(readMatchInParam(receivers[i & 1], i & 7), (i & 1) ? 0 : (i & 7) + ((i & 7) ^ 1));
    shouldBe(readMatchInstanceofParam(receivers[i & 1], i & 7), (i & 1) ? 0 : (i & 7) + ((i & 7) ^ 1) + ((i & 7) ^ 2));
}
shouldBe(reoptimizationRetryCount(sumMatchIn), 0);
shouldBe(reoptimizationRetryCount(readMatchInParam), 0);
shouldBe(reoptimizationRetryCount(readMatchInstanceofParam), 0);

// MultiGetByVal and MultiPutByVal contravening a guarded TypedArray CheckArray.
function multiGetThenGuardedRead(a, flag) {
    let x = a[0];
    if (flag)
        x += a[1];
    return x;
}
noInline(multiGetThenGuardedRead);

function multiPutThenGuardedRead(a, flag) {
    a[0] = 1;
    if (flag)
        return a[1];
    return 0;
}
noInline(multiPutThenGuardedRead);

function multiGetSubThenGuardedRead(a, flag) {
    let x = a[0];
    if (flag)
        x += a[1];
    return x;
}
noInline(multiGetSubThenGuardedRead);

function multiPutSubThenGuardedRead(a, flag) {
    a[0] = 1;
    if (flag)
        return a[1];
    return 0;
}
noInline(multiPutSubThenGuardedRead);

let i32 = new Int32Array([1, 2]);
let i32Sub = new FixedI32([1, 2]);
let u16 = new Uint16Array([1, 2]);
for (let i = 0; i < testLoopCount; ++i) {
    let isI32 = (i & 1) === 0;
    let a = isI32 ? i32 : u16;
    let b = isI32 ? i32Sub : u16;
    shouldBe(multiGetThenGuardedRead(a, isI32), isI32 ? 3 : 1);
    shouldBe(multiPutThenGuardedRead(a, isI32), isI32 ? 2 : 0);
    shouldBe(multiGetSubThenGuardedRead(b, isI32), isI32 ? 3 : 1);
    shouldBe(multiPutSubThenGuardedRead(b, isI32), isI32 ? 2 : 0);
}
shouldBe(reoptimizationRetryCount(multiGetThenGuardedRead), 0);
shouldBe(reoptimizationRetryCount(multiPutThenGuardedRead), 0);
shouldBe(reoptimizationRetryCount(multiGetSubThenGuardedRead), 0);
shouldBe(reoptimizationRetryCount(multiPutSubThenGuardedRead), 0);

// DirectArguments vs plain object: structureWouldPassArrayModeFiltering must check
// DirectArgumentsType rather than treating any NonArray structure as passing.
function makeDirectArgs(a, b, c, d) {
    return arguments;
}
noInline(makeDirectArgs);

function readDirectArgsOrWrapper(x, isArgs, i) {
    if (isArgs)
        return x[i];
    return x.data[i];
}
noInline(readDirectArgsOrWrapper);

let directArgs = makeDirectArgs(10, 20, 30, 40);
let argsWrapper = new Wrapper([10, 20, 30, 40]);
for (let i = 0; i < testLoopCount; ++i) {
    let isArgs = (i & 1) === 0;
    shouldBe(readDirectArgsOrWrapper(isArgs ? directArgs : argsWrapper, isArgs, i & 3), ((i & 3) + 1) * 10);
}
shouldBe(reoptimizationRetryCount(readDirectArgsOrWrapper), 0);

// Guarded CheckArray with no contravening check on the other path: hoisting must not occur
// when the variable's prediction includes types the ArrayMode rejects.
function stepRowsOrSkip(items, k) {
    let item = items[k & 1];
    if ((k & 1) === 0)
        return item[k & 7] + item[(k + 1) & 7];
    return 0;
}

function sumRowsOrSkip(items, n) {
    let s = 0;
    for (let k = 0; k < n; ++k)
        s += stepRowsOrSkip(items, k);
    return s;
}
noInline(sumRowsOrSkip);

function sumTypedOrSkip(items, n) {
    let s = 0;
    for (let k = 0; k < n; ++k) {
        let item = items[k & 1];
        if ((k & 1) === 0)
            s += item[k & 7] + item[(k + 1) & 7];
    }
    return s;
}
noInline(sumTypedOrSkip);

function readRowsOrSkip(x, isRows, i) {
    if (isRows)
        return x[i] + x[i ^ 1];
    return 0;
}
noInline(readRowsOrSkip);

function readTypedOrSkip(x, isTyped, i) {
    if (isTyped)
        return x[i] + x[i ^ 1];
    return 0;
}
noInline(readTypedOrSkip);

let plainObj = { data: 1 };
let rowsOrPlain = [rows, plainObj];
let typedOrPlain = [fixedView, plainObj];
for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(sumRowsOrSkip(rowsOrPlain, 16), 56);
    shouldBe(sumTypedOrSkip(typedOrPlain, 16), 56);
    let flag = (i & 1) === 0;
    let idx = i & 7;
    shouldBe(readRowsOrSkip(flag ? rows : plainObj, flag, idx), flag ? idx + (idx ^ 1) : 0);
    shouldBe(readTypedOrSkip(flag ? fixedView : plainObj, flag, idx), flag ? idx + (idx ^ 1) : 0);
}
shouldBe(reoptimizationRetryCount(sumRowsOrSkip), 0);
shouldBe(reoptimizationRetryCount(sumTypedOrSkip), 0);
shouldBe(reoptimizationRetryCount(readRowsOrSkip), 0);
shouldBe(reoptimizationRetryCount(readTypedOrSkip), 0);
