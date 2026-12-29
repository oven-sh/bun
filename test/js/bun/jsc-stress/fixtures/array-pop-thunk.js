// @bun
//@ runDefault("--useDFGJIT=0")
// The directive is not upstream's. The LLInt and the Baseline JIT now call pop() through a thunk of machine code, where
// they called the C++ function (WebKit/WebKit@243f5a7fbf), and upstream keeps popOne() in those two tiers with noDFG().
// Bun has no noDFG(): preload.js gives noFTL() under that name, so the DFG compiles popOne() and inlines pop(), and
// only its first calls go through the thunk. With the DFG off, every call does.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected " + expected);
}

function popOne(array) {
    return array.pop();
}
noInline(popOne);
noDFG(popOne);

function testInt32AndContiguous() {
    let a = [1, 2, 3];
    shouldBe(popOne(a), 3);
    shouldBe(a.length, 2);
    shouldBe(a[2], undefined);
    shouldBe(2 in a, false);
    let o = {};
    let b = ["x", o];
    shouldBe(popOne(b), o);
    shouldBe(popOne(b), "x");
    shouldBe(popOne(b), undefined);
    shouldBe(b.length, 0);
}

function testHoles() {
    let a = [1, 2, , ];
    a.length = 4;
    shouldBe(popOne(a), undefined);
    shouldBe(a.length, 3);
    shouldBe(popOne(a), undefined);
    shouldBe(a.length, 2);
    Array.prototype[1] = "proto";
    let b = [0];
    b.length = 2;
    shouldBe(popOne(b), "proto");
    shouldBe(b.length, 1);
    delete Array.prototype[1];
}

function testOther() {
    let d = [1.5, 2.5];
    shouldBe(popOne(d), 2.5);
    let f = Object.freeze([1, 2]);
    let threw = false;
    try {
        popOne(f);
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true);
    shouldBe(f.length, 2);
    let cow = [7, 8, 9];
    shouldBe(popOne(cow), 9);
    let cow2 = [7, 8, 9];
    shouldBe(cow2.length, 3);
    shouldBe(cow2[2], 9);
    let o = { length: 2, 0: "a", 1: "b" };
    shouldBe(Array.prototype.pop.call(o), "b");
    shouldBe(o.length, 1);
    let nonWritable = [1, 2];
    Object.defineProperty(nonWritable, "length", { writable: false });
    threw = false;
    try {
        popOne(nonWritable);
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true);
}

function testStack() {
    let stack = [];
    for (let i = 0; i < 1000; ++i) {
        stack.push(i & 1 ? { i } : i);
        if (i % 3 == 2) {
            let v = popOne(stack);
            shouldBe(typeof v === "object" ? v.i : v, i);
        }
    }
    while (stack.length)
        popOne(stack);
    shouldBe(popOne(stack), undefined);
}

for (let i = 0; i < testLoopCount; ++i) {
    testInt32AndContiguous();
    testHoles();
    testOther();
}
testStack();
