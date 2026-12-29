// @bun
//@ runDefault("--useDFGJIT=0")
// The directive is not upstream's. The LLInt and the Baseline JIT now call push() through a thunk of machine code,
// where they called the C++ function (WebKit/WebKit@243f5a7fbf), and upstream keeps pushOne() and pushMany() in those
// two tiers with noDFG(). Bun has no noDFG(): preload.js gives noFTL() under that name, so the DFG compiles the two
// functions and inlines push(), and only their first calls go through the thunk. With the DFG off, every call does.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected " + expected);
}

function pushOne(array, value) {
    return array.push(value);
}
noInline(pushOne);
noDFG(pushOne);

function pushMany(array, ...values) {
    return array.push(...values);
}
noInline(pushMany);
noDFG(pushMany);

function testInt32() {
    let a = [1, 2, 3];
    for (let i = 0; i < 20; ++i)
        shouldBe(pushOne(a, i), 4 + i);
    shouldBe(a.length, 23);
    shouldBe(a[22], 19);
    shouldBe(pushOne(a, 1.5), 24);
    shouldBe(a[23], 1.5);
    shouldBe(pushOne(a, "s"), 25);
    shouldBe(a[24], "s");
}

function testContiguous() {
    let a = [{}, "x"];
    let objects = [];
    for (let i = 0; i < 20; ++i) {
        let o = { i };
        objects.push(o);
        shouldBe(pushOne(a, o), 3 + i);
    }
    for (let i = 0; i < 20; ++i)
        shouldBe(a[2 + i].i, i);
    shouldBe(pushOne(a, undefined), 23);
    shouldBe(a[22], undefined);
}

function testCopyOnWrite() {
    let a = [1, 2, 3];
    shouldBe(pushOne(a, 4), 4);
    let b = [1, 2, 3];
    shouldBe(b.length, 3);
    shouldBe(b[3], undefined);
}

function testFrozen() {
    let a = Object.freeze([1, 2]);
    let threw = false;
    try {
        pushOne(a, 3);
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true);
    shouldBe(a.length, 2);
}

function testNonWritableLength() {
    let a = [1, 2];
    Object.defineProperty(a, "length", { writable: false });
    let threw = false;
    try {
        pushOne(a, 3);
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true);
    shouldBe(a.length, 2);
}

function testIndexedSetterOnPrototype() {
    let log = [];
    class Derived extends Array { }
    let d = new Derived();
    shouldBe(pushOne(d, 7), 1);
    shouldBe(d[0], 7);

    let a = [];
    let proto = Object.create(Array.prototype);
    Object.defineProperty(proto, "0", { set(v) { log.push(v); }, configurable: true });
    Object.setPrototypeOf(a, proto);
    shouldBe(pushOne(a, 9), 1);
    shouldBe(log.length, 1);
    shouldBe(log[0], 9);
}

function testNonArray() {
    let o = { length: 2 };
    shouldBe(Array.prototype.push.call(o, "a"), 3);
    shouldBe(o[2], "a");
    shouldBe(o.length, 3);
    let s = new String("ab");
    let threw = false;
    try {
        Array.prototype.push.call(s, "c");
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true);
}

function testOtherArgumentCounts() {
    let a = [1];
    shouldBe(pushMany(a), 1);
    shouldBe(pushMany(a, 2, 3), 3);
    shouldBe(a[2], 3);
    shouldBe(pushMany(a, 4, 5, 6, 7, 8, 9, 10, 11), 11);
    shouldBe(a[10], 11);
    shouldBe(pushMany(a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10), 21);
    shouldBe(a[20], 10);
    shouldBe(pushMany(a, 1, 2.5, 3), 24);
    shouldBe(a[22], 2.5);
    let b = [1, 2];
    shouldBe(pushMany(b, 3, "x", 5), 5);
    shouldBe(b[3], "x");
    shouldBe(b[4], 5);
}

function testThreeArgumentPushes() {
    let c = [];
    for (let j = 0; j < 8; ++j)
        shouldBe(pushMany(c, j, { j }, j + 1), 3 * j + 3);
    for (let j = 0; j < 8; ++j) {
        shouldBe(c[3 * j], j);
        shouldBe(c[3 * j + 1].j, j);
        shouldBe(c[3 * j + 2], j + 1);
    }
}

function testOldArrayKeepsNewValuesMultiple() {
    let a = [{ i: -1 }];
    for (let i = 0; i < 128; ++i)
        a.push({ i: -1 });
    a.length = 1;
    fullGC();
    for (let i = 0; i < 64; i += 2)
        shouldBe(pushMany(a, { i }, { i: i + 1 }), 2 + i + 1);
    edenGC();
    for (let i = 0; i < 64; ++i)
        shouldBe(a[1 + i].i, i);
}

function testGrowth() {
    let a = [];
    for (let i = 0; i < 10000; ++i)
        shouldBe(pushOne(a, i & 1 ? i : { i }), i + 1);
    for (let i = 0; i < 10000; ++i) {
        if (i & 1)
            shouldBe(a[i], i);
        else
            shouldBe(a[i].i, i);
    }
}

function testOldArrayKeepsNewValues() {
    let a = [{ i: -1 }];
    for (let i = 0; i < 64; ++i)
        a.push({ i: -1 });
    a.length = 1;
    fullGC();
    for (let i = 0; i < 64; ++i)
        shouldBe(pushOne(a, { i }), 2 + i);
    edenGC();
    for (let i = 0; i < 64; ++i)
        shouldBe(a[1 + i].i, i);
}

for (let i = 0; i < testLoopCount; ++i) {
    testInt32();
    testContiguous();
    testCopyOnWrite();
    testFrozen();
    testNonWritableLength();
    testIndexedSetterOnPrototype();
    testNonArray();
    testOtherArgumentCounts();
    testThreeArgumentPushes();
}
testOldArrayKeepsNewValues();
testOldArrayKeepsNewValuesMultiple();
testGrowth();
