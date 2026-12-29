// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ' expected: ' + expected);
}

const bound = { method() { return -1; } };
function bindThenLoop(f, n) {
    bound.method = f;
    let result = 0;
    for (let i = 0; i < n; ++i)
        result += bound.method();
    return result;
}
noInline(bindThenLoop);
for (let k = 1; k < 10; ++k)
    shouldBe(bindThenLoop(() => k, testLoopCount), k * testLoopCount);

const boundOnFirstIteration = { method() { return -1; } };
function bindOnFirstIteration(f, n) {
    let result = 0;
    for (let i = 0; i < n; ++i) {
        if (!i)
            boundOnFirstIteration.method = f;
        result += boundOnFirstIteration.method();
    }
    return result;
}
noInline(bindOnFirstIteration);
for (let k = 1; k < 10; ++k)
    shouldBe(bindOnFirstIteration(() => k, testLoopCount), k * testLoopCount);

const lazy = {
    method() {
        lazy.method = () => 1;
        return 1;
    }
};
function callLazy() {
    return lazy.method();
}
noInline(callLazy);
function replaceLazy(f) {
    lazy.method = f;
}
noInline(replaceLazy);
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(callLazy(), 1);
for (let k = 2; k < 10; ++k) {
    replaceLazy(() => k);
    for (let i = 0; i < testLoopCount / 10; ++i)
        shouldBe(callLazy(), k);
}

const numbers = { value: 0 };
function storeThenLoad(v, n) {
    numbers.value = v;
    let result = 0;
    for (let i = 0; i < n; ++i)
        result += numbers.value;
    return result;
}
noInline(storeThenLoad);
for (let k = 1; k < 10; ++k)
    shouldBe(storeThenLoad(k, testLoopCount), k * testLoopCount);

const views = { heap: null };
function updateViews(buffer) {
    views.heap = new Int32Array(buffer);
}
noInline(updateViews);
function readHeap(index) {
    return views.heap[index];
}
noInline(readHeap);
for (let k = 1; k < 5; ++k) {
    const buffer = new ArrayBuffer(16 * k);
    new Int32Array(buffer)[k] = k;
    updateViews(buffer);
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(readHeap(k), k);
}

const mixed = { value: 0 };
function storeMixed(v) {
    mixed.value = v;
}
noInline(storeMixed);
function loadMixed() {
    return mixed.value;
}
noInline(loadMixed);
const first = () => 1;
storeMixed(first);
shouldBe(loadMixed(), first);
shouldBe(loadMixed()(), 1);
for (let i = 0; i < testLoopCount; ++i) {
    storeMixed(i);
    shouldBe(loadMixed(), i);
}

const objectA = { f: null };
const objectB = { x: 0, f: null };
const functions = [() => 0, () => 1, () => 2, () => 3];
function storeF(object, f) {
    object.f = f;
}
noInline(storeF);
for (let i = 0; i < testLoopCount; ++i) {
    const object = (i & 1) ? objectA : objectB;
    const f = functions[i & 3];
    storeF(object, f);
    shouldBe(object.f, f);
    shouldBe(object.f(), i & 3);
}
