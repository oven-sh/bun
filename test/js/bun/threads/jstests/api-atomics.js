//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const symbol = Symbol();
var globalVariable;
class Instance {
    field = 0;
}
const dictionary = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ["p" + i, 0]));
const places = [
    [{ key: 0 }, "key"],
    [{ key: 0 }, { toString: () => "k" + "ey" }],
    [{ [symbol]: 0 }, symbol],
    [{ 1.5: 0 }, 1.5],
    [{ undefined: 0 }, undefined],
    [{ 4294967295: 0 }, 4294967295],
    [{ 1000000: 0 }, 1000000],
    [new Instance, "field"],
    [Object.seal({ key: 0 }), "key"],
    [Object.assign(() => {}, { key: 0 }), "key"],
    [dictionary, "p299"],
    [[0, 0], 1],
    [[0.5, 0], "1"],
    [[0], -0],
    [/x/, "lastIndex"],
    [globalThis, "globalVariable"],
    [Object.assign(globalThis, { globalProperty: 0 }), "globalProperty"],
    [Object.getPrototypeOf(Object.create({ key: 0 })), "key"],
    [Object.assign(new DataView(new ArrayBuffer(1)), { key: 0 }), "key"],
    [(function () { return arguments; })(0), 0],
];

for (const [object, key] of places) {
    const step = (name, args, result, after) => {
        shouldBe(Atomics[name](object, key, ...args), result);
        shouldBe(object[key], after);
        shouldBe(Atomics.load(object, key), after);
    };
    const token = {};
    step("store", [12], 12, 12);
    step("add", [3], 12, 15);
    step("sub", ["1"], 15, 14);
    step("and", [6], 14, 6);
    step("or", [9], 6, 15);
    step("xor", [-1], 15, -16);
    step("exchange", [0x7fffffff], -16, 0x7fffffff);
    step("add", [1.5], 0x7fffffff, 0x80000000 + 0.5);
    step("store", [1n << 64n], 1n << 64n, 1n << 64n);
    step("add", [1n], 1n << 64n, (1n << 64n) + 1n);
    shouldThrow(() => Atomics.add(object, key, 1), TypeError);

    // SameValueZero.
    step("compareExchange", [(1n << 64n) + 1n, NaN], (1n << 64n) + 1n, NaN);
    step("compareExchange", [NaN, -0], NaN, -0);
    step("compareExchange", ["0", 1], -0, -0);
    step("compareExchange", [0, "ab"], -0, "ab");
    shouldThrow(() => Atomics.add(object, key, 1), TypeError);
    step("compareExchange", [["a", "b"].join(""), token], "ab", token);
    step("compareExchange", [{}, 1], token, token);
    step("compareExchange", [token], token, undefined);

    object[key] = 0;
    inParallel(4, () => {
        for (let i = 0; i < 100; i++)
            Atomics.add(object, key, 1);
        if (key === "lastIndex")
            shouldBe(object[key], 100);
    });
    shouldBe(object[key], key === "lastIndex" ? 0 : 400);
}

// A step does not put back what a plain store has replaced.
{
    const object = { key: 0 }, array = [0], regExp = /x/;
    for (const [holder, key, store] of [
        [object, "key", value => { object.key = value; }],
        [array, 0, value => { array[0] = value; }],
        [regExp, "lastIndex", value => { regExp.lastIndex = value; }],
        [globalThis, "globalVariable", value => { globalVariable = value; }],
        [globalThis, "globalProperty", value => { globalProperty = value; }],
        (function (parameter) { return [arguments, 0, value => { parameter = value; }]; })(0),
    ]) {
        let isDone = false;
        inParallel(2, index => {
            for (let i = 0; i < 2000 && !isDone; i++) {
                if (index)
                    Atomics.add(holder, key, 0);
                else {
                    store(i);
                    shouldBe(Atomics.load(holder, key), i);
                }
            }
            isDone = true;
        });
    }
}

// Own data properties only.
const writes = ["store", "add", "sub", "and", "or", "xor", "exchange", "compareExchange"];
for (const name of [...writes, "load", "wait", "waitAsync", "notify"]) {
    const accessor = { get 0() { throw new Error("called"); }, set 0(value) { throw new Error("called"); } };
    for (const object of [{}, Object.create({ 0: 1 }), accessor, new Array(1), new Proxy({ 0: 1 }, {}), new DataView(new ArrayBuffer(8)), "string", 1, null])
        shouldThrow(() => Atomics[name](object, 0, 0, 0), TypeError);
}
for (const frozen of [Object.freeze({ 0: 1 }), Object.freeze([1])]) {
    for (const name of writes)
        shouldThrow(() => Atomics[name](frozen, 0, 2, 2), TypeError);
    shouldBe(Atomics.load(frozen, 0), 1);
}

// The operand is converted before the step.
{
    const object = { key: 1 };
    shouldBe(Atomics.add(object, "key", { valueOf() { object.key = 10; return 1; } }), 10);
    shouldBe(object.key, 11);
    shouldThrow(() => Atomics.add(object, "key", { valueOf() { delete object.key; return 1; } }), TypeError);
}

// Array literals share their elements until one is written.
{
    const literal = () => [1, 2, 3];
    Atomics.add(literal(), 0, 1);
    shouldBe(literal()[0], 1);
}

// Typed arrays are as they were.
{
    const array = new Uint8Array(1);
    Atomics.add(array, 0, 257);
    shouldBe(array[0], 1);
    shouldThrow(() => Atomics.load(array, 1), RangeError);
}

// No step is lost to the storage growing or changing its kind.
{
    const object = { count: 0 }, array = [0];
    inParallel(4, index => {
        for (let i = 0; i < 2000; i++) {
            if (index) {
                Atomics.add(object, "count", 1);
                Atomics.add(array, 0, 1);
            } else {
                object["p" + i] = i;
                array[i + 1] = i < 500 ? i : i < 1000 ? 0.5 : {};
            }
        }
    });
    shouldBe(object.count, 6000);
    shouldBe(array[0], 6000);
}

// A lock-free stack.
{
    const stack = { top: null };
    inParallel(4, () => {
        for (let i = 0; i < 2000; i++) {
            const node = { next: null };
            do
                node.next = Atomics.load(stack, "top");
            while (Atomics.compareExchange(stack, "top", node.next, node) !== node.next);
        }
    });
    let length = 0;
    for (let node = stack.top; node; node = node.next)
        length++;
    shouldBe(length, 8000);
}

// Sequentially consistent: of two threads that each store and then load the other's place, one sees the other's store.
{
    const rounds = 10000;
    const flags = [0, 1].map(() => Array.from({ length: rounds }, () => ({ isSet: false })));
    const [first, second] = inParallel(2, index => flags[index].map((flag, i) => {
        Atomics.store(flag, "isSet", true);
        return Atomics.load(flags[1 - index][i], "isSet");
    }));
    assert(first.every((sawOther, i) => sawOther || second[i]));
}
