//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Functions that measure and then copy, against a thread that changes what they measured.
function race(change, read) {
    const state = { done: false };
    inParallel(3, t => {
        if (t) {
            for (let i = 0; !Atomics.load(state, "done"); ++i)
                change(i);
            return;
        }
        try {
            for (let i = 0; i < 3000; ++i)
                read(i);
        } finally {
            Atomics.store(state, "done", true);
        }
    });
}

{
    const words = ["a", "b".repeat(200), "あ", 1234567];
    const array = new Array(8).fill("a");
    race(i => {
        for (let j = 0; j < 64; ++j)
            array[j & 7] = words[(i + (j >> 3)) & 3];
    }, () => {
        for (const word of array.join("|").split("|"))
            assert(words.some(each => each == word), word);
    });
}

for (const value of [1, 1.5, "one"]) {
    const array = [value];
    const many = new Array(100).fill(value);
    const target = (...values) => values;
    race(i => array.splice(1, Infinity, ...(i & 1 ? many : [])), () => {
        const values = target.apply(null, array);
        assert(values.length === 1 || values.length === 101);
        shouldBe(values[0], value);
        assert(values.at(-1) === value || values.at(-1) === undefined);
    });
}

(function (mapped) {
    const object = { };
    race(i => {
        for (let j = 0; j < 64; ++j)
            mapped = j & 1 ? object : 1.5;
    }, () => {
        const [value] = Array.from(arguments);
        assert(value === object || value === 1.5);
    });
})(1.5);

// Whether holes are read from the prototype changes in the middle of splice().
{
    const prototypes = [Array.prototype, { __proto__: Array.prototype, 100: "inherited" }];
    const middle = { __proto__: Array.prototype };
    race(i => Object.setPrototypeOf(middle, prototypes[i & 1]), i => {
        const array = [0, 1, 2, , 4];
        Object.setPrototypeOf(array, middle);
        if (i & 1) {
            array.splice(1, 0, 9, 9, 9, 9, 9, 9, 9, 9);
            shouldBe(array.join(""), "099999999124");
        } else {
            array.splice(0, 2, 9);
            shouldBe(array.join(""), "924");
        }
    });
}

// A sort with a comparator reads the length and then the elements. A push in between costs the array no element.
{
    const arrays = Array.from({ length: 10000 }, () => [3, undefined, 1]);
    const state = { index: 0 };
    inParallel(2, t => {
        for (let i; (i = Atomics.load(state, "index")) < arrays.length;) {
            if (t) {
                arrays[i].sort((a, b) => a - b);
                continue;
            }
            for (let delay = i % 32; delay--;)
                Atomics.load(state, "index");
            arrays[i].push(2);
            Atomics.add(state, "index", 1);
        }
    });
    for (const array of arrays)
        shouldBe(array.sort().join(), "1,2,3,");
}
