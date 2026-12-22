// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ', expected: ' + expected);
}

function shouldThrowTypeError(func) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof TypeError))
        throw new Error('not thrown TypeError: ' + error);
}

const constructors = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
if (typeof Float16Array !== 'undefined')
    constructors.push(Float16Array);

class Base {
    constructor(object) {
        return object;
    }
}

class WithFields extends Base {
    [1] = 42;
    [10] = 7;
}

function defineFields(typedArray) {
    return new WithFields(typedArray);
}

function arrayFromInto(createTarget, arrayLike) {
    return Array.from.call(createTarget, arrayLike);
}

function sloppyStore(typedArray, index, value) {
    typedArray[index] = value;
}

function strictStore(typedArray, index, value) {
    "use strict";
    typedArray[index] = value;
}

function check(createTypedArray) {
    let big = createTypedArray(16);
    shouldBe(defineFields(big), big);
    shouldBe(big[1], 42);
    shouldBe(big[10], 7);

    let small = createTypedArray(4);
    shouldThrowTypeError(() => defineFields(small));
    shouldBe(small[1], 42);
    shouldBe(small[10], undefined);

    let lastIndexRead = false;
    let arrayLike = { length: 4, 0: 1, 1: 2, 2: 3, get 3() { lastIndexRead = true; return 4; } };
    let wide;
    shouldThrowTypeError(() => arrayFromInto(function () { return wide = createTypedArray(4); }, arrayLike));
    shouldBe(lastIndexRead, true);
    shouldBe(wide[3], 4);

    lastIndexRead = false;
    let narrow;
    shouldThrowTypeError(() => arrayFromInto(function () { return narrow = createTypedArray(2); }, arrayLike));
    shouldBe(lastIndexRead, false);
    shouldBe(narrow[0], 1);
    shouldBe(narrow[1], 2);
    shouldBe(narrow[2], undefined);

    let target = createTypedArray(4);
    sloppyStore(target, 3, 5);
    shouldBe(target[3], 5);
    sloppyStore(target, 10, 1);
    shouldBe(target[10], undefined);
    strictStore(target, 2, 6);
    shouldBe(target[2], 6);
    strictStore(target, 10, 1);
    shouldBe(target[10], undefined);
}

const creators = [
    (T) => (length) => new T(length),
    (T) => (length) => new T(new ArrayBuffer(length * T.BYTES_PER_ELEMENT, { maxByteLength: 64 * T.BYTES_PER_ELEMENT })),
    (T) => (length) => {
        let buffer = new ArrayBuffer(32 * T.BYTES_PER_ELEMENT, { maxByteLength: 64 * T.BYTES_PER_ELEMENT });
        let view = new T(buffer);
        buffer.resize(length * T.BYTES_PER_ELEMENT);
        return view;
    },
];

const iterations = Math.max(testLoopCount / 4, constructors.length * creators.length);
for (let i = 0; i < iterations; ++i) {
    let T = constructors[i % constructors.length];
    let creator = creators[((i / constructors.length) | 0) % creators.length];
    check(creator(T));
}
