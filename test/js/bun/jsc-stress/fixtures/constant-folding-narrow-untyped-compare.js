// @bun
function hashIntOrString(x) {
    if (typeof x === "number") {
        if ((x | 0) == x)
            return x;
        x = "" + x;
    }
    return x.length | 0;
}

function testCompareEq(obj, x) {
    let h = hashIntOrString(x);
    return obj.hash == h;
}
noInline(testCompareEq);

function testCompareLess(obj, x) {
    let h = hashIntOrString(x);
    return obj.hash < h;
}
noInline(testCompareLess);

function boolOrString(flag, x) {
    if (flag)
        return x === 1;
    return "" + x;
}

function testBooleanCompare(obj, x) {
    let b = boolOrString(true, x);
    return (obj.flag == b) | ((obj.flag === b) << 1) | (Object.is(obj.flag, b) << 2);
}
noInline(testBooleanCompare);

function testSameValueInt(obj, x) {
    let h = hashIntOrString(x);
    return Object.is(obj.hash, h);
}
noInline(testSameValueInt);

function sloppyWithArgs(a, b) {
    let h = hashIntOrString(a);
    let r = b == h;
    return r ? arguments[0] + 100 : arguments[1];
}

function testArgsAndSinking(arr, obj) {
    let sum = 0;
    for (let i = 0; i < arr.length; ++i)
        sum += sloppyWithArgs(arr[i], obj.hash);
    return sum;
}
noInline(testArgsAndSinking);

function makeContiguousArray(values) {
    let result = ["seed"];
    result.pop();
    for (let value of values)
        result.push(value);
    return result;
}

let entry = { hash: 5, flag: true };
let intArr = makeContiguousArray([1, 2, 3, 4, 5]);

for (let i = 0; i < testLoopCount; ++i) {
    if (testCompareEq(entry, 5) !== true)
        throw new Error("bad CompareEq true");
    if (testCompareEq(entry, 4) !== false)
        throw new Error("bad CompareEq false");
    if (testCompareLess(entry, 6) !== true)
        throw new Error("bad CompareLess true");
    if (testCompareLess(entry, 5) !== false)
        throw new Error("bad CompareLess false");
    if (testBooleanCompare(entry, 1) !== 7)
        throw new Error("bad Boolean compare true");
    if (testBooleanCompare(entry, 0) !== 0)
        throw new Error("bad Boolean compare false");
    if (testSameValueInt(entry, 5) !== true)
        throw new Error("bad SameValue true");
    if (testSameValueInt(entry, 4) !== false)
        throw new Error("bad SameValue false");
    if (testArgsAndSinking(intArr, entry) !== 125)
        throw new Error("bad testArgsAndSinking");
}

if (testArgsAndSinking(makeContiguousArray([1, 2, 3, 4, 5.5]), entry) !== 25)
    throw new Error("bad testArgsAndSinking inlined exit");
if (testArgsAndSinking(intArr, { hash: 5.5, flag: true }) !== 27.5)
    throw new Error("bad testArgsAndSinking exit");

let negZeroEntry = { hash: -0, flag: false };
if (testSameValueInt(negZeroEntry, 0) !== false)
    throw new Error("bad SameValue -0 vs +0");
if (testCompareEq(negZeroEntry, 0) !== true)
    throw new Error("bad CompareEq -0 vs +0");

let strEntry = { hash: "5", flag: 1 };
if (testCompareEq(strEntry, 5) !== true)
    throw new Error("bad CompareEq string coercion");
if (testCompareLess({ hash: "4", flag: true }, 5) !== true)
    throw new Error("bad CompareLess string coercion");
if (testBooleanCompare(strEntry, 1) !== 1)
    throw new Error("bad Boolean compare non-bool");
if (testSameValueInt({ hash: NaN, flag: true }, 0) !== false)
    throw new Error("bad SameValue NaN");
