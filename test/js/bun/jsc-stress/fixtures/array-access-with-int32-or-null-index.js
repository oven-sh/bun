// @bun
function assert(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function bubbleUp(content, n) {
    var length = content.length;
    var element = content[n];
    while (true) {
        var child2N = (n + 1) << 1;
        var child1N = child2N - 1;
        var swap = null;
        if (child1N < length && content[child1N].score < element.score)
            swap = child1N;
        if (child2N < length && content[child2N].score < (swap === null ? element.score : content[child1N].score))
            swap = child2N;
        if (swap === null)
            break;
        content[n] = content[swap];
        content[swap] = element;
        n = swap;
    }
}
noInline(bubbleUp);

function readOrNull(array, index) {
    var i = null;
    if (index >= 0)
        i = index;
    return array[i];
}
noInline(readOrNull);

function makeHeap(size) {
    var content = [];
    for (var i = 0; i < size; ++i)
        content.push({ score: i });
    return content;
}

for (var i = 0; i < testLoopCount; ++i) {
    var content = makeHeap(31);
    content[0] = { score: 100 };
    bubbleUp(content, 0);
    for (var j = 0; j < content.length; ++j) {
        var c1 = 2 * j + 1, c2 = 2 * j + 2;
        if (c1 < content.length)
            assert(content[j].score <= content[c1].score, true);
        if (c2 < content.length)
            assert(content[j].score <= content[c2].score, true);
    }
    assert(readOrNull(content, j % 31) !== undefined, true);
}

var array = [1, 2, 3];
array.null = "null-key";
array.undefined = "undefined-key";
assert(readOrNull(array, -1), "null-key");
assert(readOrNull(array, 1), 2);

function writeOrNull(array, index, value) {
    var i = null;
    if (index >= 0)
        i = index;
    array[i] = value;
}
noInline(writeOrNull);

var target = [0, 0, 0, 0];
for (var i = 0; i < testLoopCount; ++i)
    writeOrNull(target, i & 3, i);
writeOrNull(target, -1, "null-value");
assert(target.null, "null-value");
assert(target.length, 4);

function stringReadOrNull(str, index) {
    var i = null;
    if (index >= 0)
        i = index;
    return str[i];
}
noInline(stringReadOrNull);

for (var i = 0; i < testLoopCount; ++i)
    assert(stringReadOrNull("abcd", i & 3), "abcd"[i & 3]);
assert(stringReadOrNull("abcd", -1), undefined);

function argumentsReadOrNull(index) {
    var i = null;
    if (index >= 0)
        i = index;
    return arguments[i];
}
noInline(argumentsReadOrNull);

for (var i = 0; i < testLoopCount; ++i)
    assert(argumentsReadOrNull((i & 1) + 1, 10, 20), (i & 1) ? 20 : 10);
assert(argumentsReadOrNull(-1, 10, 20), undefined);

function writeUndecidedOrNull(index, value) {
    var a = [];
    var i = null;
    if (index >= 0)
        i = index;
    a[i] = value;
    return a;
}
noInline(writeUndecidedOrNull);

for (var i = 0; i < testLoopCount; ++i) {
    var a = writeUndecidedOrNull(0, i);
    assert(a[0], i);
}
var aNull = writeUndecidedOrNull(-1, 99);
assert(aNull.null, 99);
assert(aNull.length, 0);

function multiReadOrNull(array, index) {
    var i = null;
    if (index >= 0)
        i = index;
    return array[i];
}
noInline(multiReadOrNull);

var i32a = new Int32Array([10, 20, 30, 40]);
var f64a = new Float64Array([1.5, 2.5, 3.5, 4.5]);
i32a.null = "i32-null";
for (var i = 0; i < testLoopCount; ++i) {
    var a = (i & 1) ? i32a : f64a;
    assert(multiReadOrNull(a, i & 3), a[i & 3]);
}
assert(multiReadOrNull(i32a, -1), "i32-null");
assert(multiReadOrNull(f64a, -1), undefined);

function multiWriteOrNull(array, index, value) {
    var i = null;
    if (index >= 0)
        i = index;
    array[i] = value;
}
noInline(multiWriteOrNull);

var u32a = new Uint32Array(4);
var i32b = new Int32Array(4);
for (var i = 0; i < testLoopCount; ++i) {
    var a = (i & 1) ? i32b : u32a;
    multiWriteOrNull(a, i & 3, i);
}
multiWriteOrNull(i32b, -1, 77);
assert(i32b.null, 77);

function atomicsOrNull(ta, index) {
    var i = null;
    if (index >= 0)
        i = index;
    Atomics.store(ta, i, 1);
    Atomics.add(ta, i, 2);
    Atomics.compareExchange(ta, i, 3, 5);
    return Atomics.load(ta, i);
}
noInline(atomicsOrNull);

var sab = new SharedArrayBuffer(16);
var sharedI32 = new Int32Array(sab);
for (var i = 0; i < testLoopCount; ++i)
    assert(atomicsOrNull(sharedI32, i & 3), 5);
sharedI32[0] = 0;
assert(atomicsOrNull(sharedI32, -1), 5);
assert(sharedI32[0], 5);

function inOrNull(array, index) {
    var i = null;
    if (index >= 0)
        i = index;
    return i in array;
}
noInline(inOrNull);

var inArr = [1, 2, 3, 4];
for (var i = 0; i < testLoopCount; ++i)
    assert(inOrNull(inArr, i & 3), true);
assert(inOrNull(inArr, -1), false);
inArr.null = 1;
assert(inOrNull(inArr, -1), true);

function onlyNullReachesAccess(array, flag, index) {
    var i = null;
    if (flag)
        i = index;
    if (!flag)
        return array[i];
    return i;
}
noInline(onlyNullReachesAccess);

var onlyNullArr = [1, 2, 3];
onlyNullArr.null = "always-null";
for (var i = 0; i < testLoopCount; ++i) {
    assert(onlyNullReachesAccess(onlyNullArr, false, 0), "always-null");
    if ((i & 15) === 0)
        assert(onlyNullReachesAccess(onlyNullArr, true, i & 3), i & 3);
}
