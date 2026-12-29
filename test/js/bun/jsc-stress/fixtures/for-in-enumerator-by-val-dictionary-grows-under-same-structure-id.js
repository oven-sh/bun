// @bun

// Checks that for-in reads and writes in DFG and FTL code reach the right slot when the object was
// already a dictionary at compile time and gains out-of-line properties afterwards. A dictionary
// keeps its StructureID when it grows or is flattened.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: expected ${expected} but got ${actual}`);
}

function id() { return this; }

// Reads out-of-line properties of x in a loop compiled while x had none.
function readLane() {
    function f(o, x) {
        let r = 0;
        for (let p in o)
            r = id.call(x)[p];
        return r;
    }

    const grow = 100;
    let x = { k: 1 };
    // Make x an uncacheable dictionary. Its StructureID stays the same from here on.
    for (let i = 0; i < 200; ++i)
        Object.defineProperty(x, 'k', { writable: (i & 1) === 0, value: 1 });

    // Run the loop body once so it profiles x, then tier f up without running the body again.
    f({ a: 1 }, x);
    for (let i = 0; i < testLoopCount; ++i)
        f({}, x);

    // k and p0 are inline; p1..p99 are out-of-line.
    for (let i = 0; i < grow; ++i)
        x['p' + i] = 1000 + i;

    // Flatten x through a get_by_id IC.
    function g(o) { return o.k; }
    for (let i = 0; i < 200; ++i)
        g(x);

    // f returns the last property enumerated, p99.
    for (let i = 0; i < 3; ++i)
        shouldBe(f(x, x), 1000 + grow - 1);
}

// Writes out-of-line properties of x in a loop compiled while x had none. EnumeratorPutByVal
// takes its slow path for structures with read-only or accessor properties, or with a replacement
// watchpoint, so x is made a dictionary without any of those.
function writeLane() {
    function f(o, x, src) {
        for (let p in o) {
            const w = src[p];
            // Reading the value before evaluating the base keeps x's structure proven at the store.
            if (w !== undefined)
                id.call(x)[p] = w;
        }
    }

    const grow = 4;
    let x = { k: 1 };
    let neighbour = { k: 2 }; // Typically allocated right after x.

    // Private-method brands lengthen x's transition chain without adding read-only or accessor
    // properties. Then one attribute change makes x an uncacheable dictionary.
    function Base() { return x; } // Return override installs each C's brand on x.
    for (let i = 0; i < 150; ++i) {
        class C extends Base { #m() { } }
        new C();
    }
    Object.defineProperty(x, 'k', { value: 1, writable: true, enumerable: true, configurable: false });

    // Run the loop body once so it profiles x, then tier f up without running the body again.
    f({ k: 9 }, x, { k: 1 });
    const empty = {};
    for (let i = 0; i < testLoopCount; ++i)
        f(empty, x, empty);

    // k and p0 are inline; p1..p3 are out-of-line.
    for (let i = 0; i < grow; ++i)
        Object.defineProperty(x, 'p' + i, { value: 1000 + i, writable: true, enumerable: true, configurable: true });

    // Flatten x through a get_by_id that finds its property on the prototype.
    function protoHit(o) { return o.hasOwnProperty; }
    for (let i = 0; i < 8; ++i)
        protoHit(x);

    // The stores must land in x's out-of-line storage and leave neighbour alone.
    f(x, x, { p3: 0x1337 });
    shouldBe(Object.getOwnPropertyDescriptor(x, 'p3').value, 0x1337);
    shouldBe(neighbour.k, 2);

    f(x, x, { p2: 0x1338 });
    shouldBe(Object.getOwnPropertyDescriptor(x, 'p2').value, 0x1338);
    shouldBe(Object.getOwnPropertyDescriptor(x, 'p3').value, 0x1337);
    shouldBe(neighbour.k, 2);
}

readLane();
writeLane();
