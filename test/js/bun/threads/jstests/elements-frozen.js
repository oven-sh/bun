//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const length = 200;
const makers = [i => i, i => i + 0.5, i => `s${i}`].map(valueAt => () => Array.from({ length }, (_, i) => valueAt(i)));

// Each of these moves the elements of a frozen array into a sparse map. It has to look frozen all the while.
const attempts = [
    array => Reflect.set(array, "name", 1),
    array => Reflect.defineProperty(array, 0, { }),
    array => Reflect.setPrototypeOf(array, null),
    array => Object.create(array),
];
const checks = [
    array => !Object.isExtensible(array) && !Reflect.isExtensible(array),
    array => Object.isFrozen(array) && Object.isSealed(array),
    array => !Object.getOwnPropertyDescriptor(array, 1).writable && !Object.getOwnPropertyDescriptor(array, "length").writable,
    array => { array[1] = -1; return array[1] !== -1 && array.length === length; },
];
for (const check of checks) {
    const arrays = Array.from({ length: 48 }, (_, i) => Object.freeze(makers[i % makers.length]()));
    const shared = { array: arrays[0], seen: null };
    inParallel(2, id => {
        if (id) {
            try {
                for (let array; shared.seen = array = shared.array;)
                    assert(check(array), String(check));
            } finally {
                shared.hasEnded = true;
            }
            return;
        }
        while (!shared.seen && !shared.hasEnded) { }
        arrays.forEach((array, i) => attempts[i % attempts.length](shared.array = array));
        shared.array = null;
    });
}

// A store either is in the frozen array or throws.
for (let round = 0; round < 12; ++round) {
    const array = makers[round % makers.length]();
    if (round & 1)
        array.name = "name";
    const state = { ready: 0 };
    const [frozen, ...lastStored] = inParallel(4, id => {
        "use strict";
        if (!id) {
            while (Atomics.load(state, "ready") < 3) { }
            return Object.freeze(array).slice(1, 4);
        }
        let count = 0;
        shouldThrow(() => {
            for (;;) {
                array[id] = count + 1;
                if (++count === 5000)
                    Atomics.add(state, "ready", 1);
            }
        }, TypeError);
        return count;
    });
    shouldBe(String(frozen), String(lastStored));
    shouldBe(String(array.slice(1, 4)), String(lastStored));
}
