// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function indexOfObject(array, value) {
    return array.indexOf(value);
}
noInline(indexOfObject);

function indexOfObjectFrom(array, value, fromIndex) {
    return array.indexOf(value, fromIndex);
}
noInline(indexOfObjectFrom);

function includesObject(array, value) {
    return array.includes(value);
}
noInline(includesObject);

function includesObjectFrom(array, value, fromIndex) {
    return array.includes(value, fromIndex);
}
noInline(includesObjectFrom);

function indexOfDouble(array, value) {
    return array.indexOf(value);
}
noInline(indexOfDouble);

function indexOfDoubleFrom(array, value, fromIndex) {
    return array.indexOf(value, fromIndex);
}
noInline(indexOfDoubleFrom);

function includesDouble(array, value) {
    return array.includes(value);
}
noInline(includesDouble);

function includesDoubleFrom(array, value, fromIndex) {
    return array.includes(value, fromIndex);
}
noInline(includesDoubleFrom);

function makeObjectArray(length) {
    let array = [];
    for (let i = 0; i < length; ++i)
        array.push({ i });
    return array;
}

function makeDoubleArray(length) {
    let array = [];
    for (let i = 0; i < length; ++i)
        array.push(i + 0.5);
    return array;
}

function sampledPositions(length) {
    let seen = new Set();
    for (let position of [
        0, 1, 3, 4, 5, 11, 12, 19, 20, 67, 68, 69,
        (length >> 1) - 1, length >> 1
    ]) {
        if (position >= 0 && position < length)
            seen.add(position);
    }
    for (let position = Math.max(0, length - 20); position < length; ++position)
        seen.add(position);
    return [...seen];
}

let missing = { };
let smallObjectArrays = [0, 1, 4, 5, 15, 16, 31, 63, 64, 67, 68, 69, 70].map(makeObjectArray);
let longObjectArrays = [83, 84, 85, 99, 100, 131, 132, 133, 255, 1000, 2731].map(makeObjectArray);
let smallDoubleArrays = [0, 1, 4, 5, 12, 13, 67, 68, 69, 70].map(makeDoubleArray);
let longDoubleArrays = [83, 84, 85, 131, 132, 133, 300].map(makeDoubleArray);

let duplicateObjectArray = makeObjectArray(100);
let duplicateDoubleArray = makeDoubleArray(100);
let duplicatePairs = [
    [4, 5], [6, 7], [18, 19],
    [4, 11], [7, 10],
    [5, 12], [11, 12],
    [12, 13], [12, 19], [15, 18],
    [84, 85], [84, 91], [87, 90],
    [92, 93]
];

let fromObjectArray = makeObjectArray(75);
let fromDoubleArray = makeDoubleArray(75);
let fromIndices = [0, 1, 6, 7, 8, -68, -67];

let zeroDoubleArray = makeDoubleArray(100);
let specialPositions = [1, 4, 11, 12, 19, 67, 68, 84, 92, 99];

let nanDoubleArray = makeDoubleArray(100);
for (let pos of [2, 5, 18, 67, 85, 99])
    nanDoubleArray[pos] = NaN;

let holeyDoubleArray = makeDoubleArray(100);
delete holeyDoubleArray[10];
delete holeyDoubleArray[75];

function checkObjectArrays() {
    for (let array of smallObjectArrays) {
        let length = array.length;
        for (let i = 0; i < length; ++i) {
            shouldBe(indexOfObject(array, array[i]), i);
            shouldBe(includesObject(array, array[i]), true);
        }
        shouldBe(indexOfObject(array, missing), -1);
        shouldBe(includesObject(array, missing), false);
    }

    for (let array of longObjectArrays) {
        for (let i of sampledPositions(array.length)) {
            shouldBe(indexOfObject(array, array[i]), i);
            shouldBe(includesObject(array, array[i]), true);
        }
        shouldBe(indexOfObject(array, missing), -1);
        shouldBe(includesObject(array, missing), false);
    }
}

function checkDoubleArrays() {
    for (let array of smallDoubleArrays) {
        let length = array.length;
        for (let i = 0; i < length; ++i) {
            shouldBe(indexOfDouble(array, i + 0.5), i);
            shouldBe(includesDouble(array, i + 0.5), true);
        }
        shouldBe(indexOfDouble(array, 1000.5), -1);
        shouldBe(includesDouble(array, 1000.5), false);
        shouldBe(indexOfDouble(array, NaN), -1);
        shouldBe(includesDouble(array, NaN), false);
    }

    for (let array of longDoubleArrays) {
        for (let i of sampledPositions(array.length)) {
            shouldBe(indexOfDouble(array, i + 0.5), i);
            shouldBe(includesDouble(array, i + 0.5), true);
        }
        shouldBe(indexOfDouble(array, 1000.5), -1);
        shouldBe(includesDouble(array, 1000.5), false);
        shouldBe(indexOfDouble(array, NaN), -1);
        shouldBe(includesDouble(array, NaN), false);
    }
}

function checkEdgeCases() {
    for (let [first, second] of duplicatePairs) {
        let savedObject = duplicateObjectArray[second];
        duplicateObjectArray[second] = duplicateObjectArray[first];
        shouldBe(indexOfObject(duplicateObjectArray, duplicateObjectArray[first]), first);
        shouldBe(includesObject(duplicateObjectArray, duplicateObjectArray[first]), true);
        duplicateObjectArray[second] = savedObject;

        let savedDouble = duplicateDoubleArray[second];
        duplicateDoubleArray[second] = duplicateDoubleArray[first];
        shouldBe(indexOfDouble(duplicateDoubleArray, duplicateDoubleArray[first]), first);
        shouldBe(includesDouble(duplicateDoubleArray, duplicateDoubleArray[first]), true);
        duplicateDoubleArray[second] = savedDouble;
    }

    for (let fromIndex of fromIndices) {
        let start = fromIndex < 0 ? Math.max(0, fromObjectArray.length + fromIndex) : fromIndex;
        if (start > 0) {
            shouldBe(indexOfObjectFrom(fromObjectArray, fromObjectArray[start - 1], fromIndex), -1);
            shouldBe(includesObjectFrom(fromObjectArray, fromObjectArray[start - 1], fromIndex), false);
            shouldBe(indexOfDoubleFrom(fromDoubleArray, fromDoubleArray[start - 1], fromIndex), -1);
            shouldBe(includesDoubleFrom(fromDoubleArray, fromDoubleArray[start - 1], fromIndex), false);
        }
        for (let pos of [start, start + 4, start + 19, fromObjectArray.length - 1]) {
            if (pos < fromObjectArray.length) {
                shouldBe(indexOfObjectFrom(fromObjectArray, fromObjectArray[pos], fromIndex), pos);
                shouldBe(includesObjectFrom(fromObjectArray, fromObjectArray[pos], fromIndex), true);
                shouldBe(indexOfDoubleFrom(fromDoubleArray, fromDoubleArray[pos], fromIndex), pos);
                shouldBe(includesDoubleFrom(fromDoubleArray, fromDoubleArray[pos], fromIndex), true);
            }
        }
        shouldBe(indexOfObjectFrom(fromObjectArray, missing, fromIndex), -1);
        shouldBe(includesObjectFrom(fromObjectArray, missing, fromIndex), false);
        shouldBe(indexOfDoubleFrom(fromDoubleArray, 1000.5, fromIndex), -1);
        shouldBe(includesDoubleFrom(fromDoubleArray, 1000.5, fromIndex), false);
    }

    for (let pos of specialPositions) {
        let saved = zeroDoubleArray[pos];
        zeroDoubleArray[pos] = -0;
        shouldBe(indexOfDouble(zeroDoubleArray, 0), pos);
        shouldBe(includesDouble(zeroDoubleArray, 0), true);
        shouldBe(indexOfDouble(zeroDoubleArray, -0), pos);
        shouldBe(includesDouble(zeroDoubleArray, -0), true);
        zeroDoubleArray[pos] = 0;
        shouldBe(indexOfDouble(zeroDoubleArray, -0), pos);
        shouldBe(includesDouble(zeroDoubleArray, -0), true);
        zeroDoubleArray[pos] = saved;
    }

    shouldBe(indexOfDouble(nanDoubleArray, NaN), -1);
    shouldBe(includesDouble(nanDoubleArray, NaN), true);
    shouldBe(indexOfDouble(nanDoubleArray, 68.5), 68);
    shouldBe(includesDouble(nanDoubleArray, 68.5), true);

    shouldBe(indexOfDouble(holeyDoubleArray, undefined), -1);
    shouldBe(includesDouble(holeyDoubleArray, undefined), true);
    shouldBe(indexOfDouble(holeyDoubleArray, NaN), -1);
    shouldBe(includesDouble(holeyDoubleArray, NaN), false);
    shouldBe(indexOfDouble(holeyDoubleArray, 10.5), -1);
    shouldBe(includesDouble(holeyDoubleArray, 10.5), false);
    shouldBe(indexOfDouble(holeyDoubleArray, 75.5), -1);
    shouldBe(includesDouble(holeyDoubleArray, 75.5), false);
    shouldBe(indexOfDouble(holeyDoubleArray, 76.5), 76);
    shouldBe(includesDouble(holeyDoubleArray, 76.5), true);
}

function warmup() {
    for (let i = 0; i < testLoopCount; ++i) {
        let pos = i % 76;
        let expected = pos < 75 ? pos : -1;
        let objTarget = pos < 75 ? fromObjectArray[pos] : missing;
        let dblTarget = pos < 75 ? pos + 0.5 : 1000.5;
        shouldBe(indexOfObject(fromObjectArray, objTarget), expected);
        shouldBe(includesObject(fromObjectArray, objTarget), expected !== -1);
        shouldBe(indexOfDouble(fromDoubleArray, dblTarget), expected);
        shouldBe(includesDouble(fromDoubleArray, dblTarget), expected !== -1);

        let fromIndex = (i & 1) ? 7 : 8;
        let expectedFrom = pos >= fromIndex && pos < 75 ? pos : -1;
        shouldBe(indexOfObjectFrom(fromObjectArray, objTarget, fromIndex), expectedFrom);
        shouldBe(includesObjectFrom(fromObjectArray, objTarget, fromIndex), expectedFrom !== -1);
        shouldBe(indexOfDoubleFrom(fromDoubleArray, dblTarget, fromIndex), expectedFrom);
        shouldBe(includesDoubleFrom(fromDoubleArray, dblTarget, fromIndex), expectedFrom !== -1);
    }
}

warmup();
checkObjectArrays();
checkDoubleArrays();
checkEdgeCases();
