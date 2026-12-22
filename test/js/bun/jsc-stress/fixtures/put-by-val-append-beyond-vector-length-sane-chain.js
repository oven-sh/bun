// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function appendDouble(n, table) {
    let result = [];
    for (let i = 0; i < n; ++i)
        result[i] = table[i & 3] + 0.5;
    return result;
}
noInline(appendDouble);

function appendInt32(n, table) {
    let result = [];
    for (let i = 0; i < n; ++i)
        result[i] = table[i & 3] | 0;
    return result;
}
noInline(appendInt32);

function appendContiguous(n, table) {
    let result = [];
    for (let i = 0; i < n; ++i)
        result[i] = table[i & 3];
    return result;
}
noInline(appendContiguous);

function appendFreshObjectsStrict(n) {
    "use strict";
    let result = [];
    for (let i = 0; i < n; ++i)
        result[i] = { value: i };
    return result;
}
noInline(appendFreshObjectsStrict);

function appendDoubleStrict(n) {
    "use strict";
    let result = [];
    for (let i = 0; i < n; ++i)
        result[i] = i + 0.5;
    return result;
}
noInline(appendDoubleStrict);

function storeAt(array, index, value) {
    array[index] = value;
    return array;
}
noInline(storeAt);

function appendAndReadBack(n, other) {
    let result = [];
    let sum = 0;
    for (let i = 0; i < n; ++i) {
        result[i] = other[i & 3] + 0.5;
        sum += result.length + result[i >> 1] + other.length;
    }
    return sum;
}
noInline(appendAndReadBack);

function expectedAppendAndReadBack(n, other) {
    let result = [];
    let sum = 0;
    for (let i = 0; i < n; ++i) {
        result.push(other[i & 3] + 0.5);
        sum += result.length + result[i >> 1] + other.length;
    }
    return sum;
}

function shouldBeElements(array, n, expected) {
    shouldBe(array.length, n);
    for (let j = 0; j < n; ++j)
        shouldBe(array[j], expected(j));
}

let numbers = [1, 2, 3, 4];
let objects = [{ }, { }, { }, { }];
for (let i = 0; i < testLoopCount; ++i) {
    let n = 12 + (i & 15);
    let checkAll = !(i & 15);
    let d = appendDouble(n, numbers);
    let a = appendInt32(n, numbers);
    let c = appendContiguous(n, objects);
    let f = appendFreshObjectsStrict(n);
    let ds = appendDoubleStrict(n);
    if (checkAll) {
        shouldBeElements(d, n, (j) => numbers[j & 3] + 0.5);
        shouldBeElements(a, n, (j) => numbers[j & 3]);
        shouldBeElements(c, n, (j) => objects[j & 3]);
        shouldBe(f.length, n);
        for (let j = 0; j < n; ++j)
            shouldBe(f[j].value, j);
        shouldBeElements(ds, n, (j) => j + 0.5);
    } else {
        shouldBe(d.length, n);
        shouldBe(a.length, n);
        shouldBe(c.length, n);
        shouldBe(f.length, n);
        shouldBe(ds.length, n);
        shouldBe(d[n - 1], numbers[(n - 1) & 3] + 0.5);
        shouldBe(a[n - 1], numbers[(n - 1) & 3]);
        shouldBe(c[n - 1], objects[(n - 1) & 3]);
        shouldBe(f[n - 1].value, n - 1);
        shouldBe(ds[n - 1], n - 0.5);
    }
    let s = storeAt([1.5, 2.5], 2, 3.5);
    shouldBe(s.length, 3);
    shouldBe(s[2], 3.5);
    let h = storeAt([1.5, 2.5], 64, 3.5);
    shouldBe(h.length, 65);
    shouldBe(h[64], 3.5);
    shouldBe(10 in h, false);
    shouldBe(appendAndReadBack(n, numbers), expectedAppendAndReadBack(n, numbers));
}

// Stores past the end that must take the generic path: a hole, a sparse index, a negative index,
// and an append that an indexed setter on Array.prototype intercepts.
let holey = storeAt([1.5, 2.5], 5, 3.5);
shouldBe(holey.length, 6);
shouldBe(holey[5], 3.5);
shouldBe(3 in holey, false);

let sparse = storeAt([1.5, 2.5], 200000, 3.5);
shouldBe(sparse.length, 200001);
shouldBe(sparse[200000], 3.5);

let negative = storeAt([1.5, 2.5], -1, 3.5);
shouldBe(negative.length, 2);
shouldBe(negative[-1], 3.5);

let setterValue;
Object.defineProperty(Array.prototype, 2, { set(v) { setterValue = v; }, configurable: true });
let intercepted = storeAt([1.5, 2.5], 2, 3.5);
shouldBe(setterValue, 3.5);
shouldBe(intercepted.length, 2);
let d = appendDouble(4, numbers);
shouldBe(d.length, 4);
shouldBe(d[0], 1.5);
shouldBe(d.hasOwnProperty(2), false);
shouldBe(setterValue, 3.5);
