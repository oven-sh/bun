//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// One thread takes fresh objects through their changes while the others read the current one.
function readDuring(make, change, read) {
    const state = { current: make() };
    inParallel(3, index => {
        if (index) {
            for (let current; current = state.current;)
                read(current);
            return;
        }
        try {
            for (let i = 0; i < 2000; ++i)
                change(state.current = make());
        } finally {
            state.current = null;
        }
    });
}

const symbol = Symbol();
const accessor = { get: () => "key" };

function changeProperties(object) {
    for (const key of ["key", symbol]) {
        Object.defineProperty(object, key, accessor);
        Object.defineProperty(object, key, { value: "key" });
        delete object[key];
        object[typeof key] = "in the same slot";
    }
    object.a = object.b = object.c = object.d = object.e = object.f = "other";
    object.key = "key";
}

function readProperties(object) {
    shouldBe(object.key ?? "key", "key");
    shouldBe(object[symbol] ?? "key", "key");
}

readDuring(() => ({ key: "key", [symbol]: "key" }), changeProperties, readProperties);
readDuring(() => Object.assign([], { key: "key", [symbol]: "key" }), changeProperties, readProperties);
readDuring(() => Object.create({ key: "key", [symbol]: "key" }), object => changeProperties(object.__proto__), readProperties);

readDuring(() => new Array(200).fill(7), array => {
    array[199] = 0.5;
    array[199] = "contiguous";
    array.pop();
    array.shift();
    array.shift();
    array.unshift(7);
    array.length = 2;
}, array => {
    const { length } = array;
    assert(length >= 2 && length <= 200);
    shouldBe(array[0], 7);
    shouldBe(array[150] ?? 7, 7);
    const [, second] = array;
    shouldBe(second, 7);
});
