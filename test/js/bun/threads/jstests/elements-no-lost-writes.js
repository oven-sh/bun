//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Each thread has its own indices, so every store has to be there at the end, whatever the others did to the storage.
const threads = 4;
const valueFor = [i => i, i => i + 0.5, i => `s${i}`, i => ({ i })];

function check(target, length, kinds) {
    for (let i = 0; i < length; ++i) {
        const kind = kinds[i % threads];
        if (kind === 3)
            shouldBe(target[i].i, i);
        else
            shouldBe(target[i], valueFor[kind](i));
    }
}

const makers = [
    length => new Array(length),
    length => new Array(length).fill(0),
    () => [],
    () => [1, 2, 3],
    () => ({}),
    () => Object.assign([], { name: 1 }),
    length => { const array = []; array[length + 200000] = 1; return array; },
];

for (const kinds of [[0, 0, 0, 0], [0, 1, 0, 1], [0, 1, 2, 3]]) {
    for (const [count, length] of [[60, 40], [1, 6000]]) {
        const targets = makers.flatMap(make => Array.from({ length: count }, () => make(length)));
        inParallel(threads, id => {
            const value = valueFor[kinds[id]];
            for (const target of targets) {
                for (let i = id; i < length; i += threads)
                    target[i] = value(i);
            }
        });
        for (const target of targets)
            check(target, length, kinds);
    }
}

// A counter in an element never goes back while the storage is grown, converted and given named properties.
for (let round = 0; round < 6; ++round) {
    const array = [0, 0];
    const count = 5000;
    inParallel(4, id => {
        let last = 0;
        for (let i = 0; i < count; ++i) {
            if (id < 2)
                ++array[id];
            else if (id === 2) {
                array[i + 2] = i === 1000 ? 0.5 : i === 2000 ? "string" : i;
                if (!(i % 200))
                    array[`p${i}`] = i;
                if (i === 4000)
                    array[1e6] = 1;
            } else {
                const value = array[0];
                assert(value >= last && value <= count, `saw ${value} after ${last}`);
                last = value;
            }
        }
    });
    shouldBe(array[0], count);
    shouldBe(array[1], count);
}
