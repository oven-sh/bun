//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// The first thread keeps moving the storage that the others store into.
function storeDuring(make, move, ...stores) {
    const state = { current: make() };
    inParallel(stores.length + 1, index => {
        if (index) {
            for (let current, value = 0; current = state.current; ++value)
                shouldBe(stores[index - 1](current, value), value);
            return;
        }
        try {
            for (let i = 0; i < 1000; ++i)
                move(state.current = make());
        } finally {
            state.current = null;
        }
    });
}

class Fields extends Array {
    #field = 0;
    replaced = 0;

    store(value) {
        this.#field = value;
        return this.#field;
    }
}

const names = Array.from({ length: 20 }, (_, i) => "name" + i);
storeDuring(() => new Fields, object => {
    for (const name of names)
        object.push(object[name] = name);
    for (const name of names)
        shouldBe(object[name], name);
}, (object, value) => object.store(value),
(object, value) => (object.replaced = value, object.replaced),
(object, value) => (object.added = value, object.added));

storeDuring(() => [0, 0, 0], array => {
    for (const value of [1, 0.5, "contiguous"]) {
        for (let i = 0; i < 20; ++i)
            array.push(value);
    }
}, ...[0, 1, 2].map(index => (array, value) => (array[index] = value, array[index])));

for (const wrap of [value => value, value => value + 0.5, value => [value]]) {
    const count = 10000;
    const pushed = [];
    const filled = new Array(4 * count).fill(wrap(-1));
    inParallel(4, index => {
        for (let i = index; i < 4 * count; i += 4) {
            const value = wrap(i);
            shouldBe(pushed[pushed.push(value) - 1], value);
            filled[i] = wrap(i);
        }
    });
    edenGC();
    const unwrap = value => Array.isArray(value) ? value[0] : Math.floor(value);
    shouldBe(new Set(pushed.map(unwrap)).size, 4 * count);
    filled.forEach((value, i) => shouldBe(unwrap(value), i));
}
