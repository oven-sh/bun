// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function sumWithConstantIndices(array, coefficients, length) {
    let sum = 0;
    for (let i = 0; i < length; ++i) {
        let a = coefficients[0];
        let b = coefficients[1];
        let c = coefficients[2];
        let d = coefficients[3];
        sum += array[i] * a + b + c + d;
        sum += coefficients[7] + coefficients[6];
    }
    return sum;
}
noInline(sumWithConstantIndices);

function readWithDominatingCheck(coefficients, flag) {
    if (7 < coefficients.length) {
        if (flag)
            return coefficients[7] + coefficients[0];
        return coefficients[7];
    }
    return -1;
}
noInline(readWithDominatingCheck);

function readColdNegativeConstant(array, useNegative) {
    let idx = useNegative ? -1 : 0;
    if (idx < array.length)
        return array[idx];
    return -2;
}
noInline(readColdNegativeConstant);

function readUndecidedConstant(flag) {
    let arr = new Array(4);
    let idx = flag ? 2 : -1;
    return arr[idx];
}
noInline(readUndecidedConstant);

function bridge(a, x) {
    if (x === 5) {
        let r = a[x];
        r += a[5];
        r += a[0];
        return r;
    }
    return 0;
}
noInline(bridge);

function bridgeOutOfBounds(a, x) {
    if (x === 5) {
        let r = a[x];
        r += a[6];
        return r;
    }
    return 0;
}
noInline(bridgeOutOfBounds);

function toLengthWithConstantBound(len) {
    let arrayLike = { length: len, 0: 10, 1: 20, 2: 30, 3: 40 };
    if (len === 4)
        return Array.prototype.indexOf.call(arrayLike, 30);
    return Array.prototype.indexOf.call(arrayLike, 10);
}
noInline(toLengthWithConstantBound);

let array = new Int32Array(64);
for (let i = 0; i < array.length; ++i)
    array[i] = i;
let coefficients = new Int32Array([2, 3, 4, 5, 6, 7, 8, 9]);
let expected = 0;
for (let i = 0; i < array.length; ++i)
    expected += array[i] * 2 + 3 + 4 + 5 + 9 + 8;

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(sumWithConstantIndices(array, coefficients, array.length), expected);
    shouldBe(readWithDominatingCheck(coefficients, (i & 1) === 0), (i & 1) === 0 ? 11 : 9);
    shouldBe(readColdNegativeConstant(array, false), 0);
    shouldBe(readUndecidedConstant(true), undefined);
    shouldBe(bridge(coefficients, (i & 1) === 0 ? 5 : 1), (i & 1) === 0 ? 16 : 0);
    shouldBe(bridgeOutOfBounds(coefficients, (i & 1) === 0 ? 5 : 1), (i & 1) === 0 ? 15 : 0);
    shouldBe(toLengthWithConstantBound((i & 1) === 0 ? 4 : 2), (i & 1) === 0 ? 2 : 0);
}

let short3 = new Int32Array([2, 3, 4]);
let short6 = new Int32Array([2, 3, 4, 5, 6, 7]);
let short7 = new Int32Array([2, 3, 4, 5, 6, 7, 8]);
shouldBe(Number.isNaN(sumWithConstantIndices(array, short3, 1)), true);
shouldBe(Number.isNaN(sumWithConstantIndices(array, short7, 1)), true);
shouldBe(readWithDominatingCheck(short7, true), -1);
shouldBe(readColdNegativeConstant(array, true), undefined);
shouldBe(readUndecidedConstant(false), undefined);
shouldBe(Number.isNaN(bridge(short3, 5)), true);
shouldBe(bridge(short6, 5), 16);
shouldBe(Number.isNaN(bridgeOutOfBounds(short6, 5)), true);
shouldBe(toLengthWithConstantBound(-1), -1);
