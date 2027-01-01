//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// At all times the array has n elements that are all n.
const copies = [
    a => a.slice(),
    a => [...a],
    a => Array.from(a),
    a => a.concat(),
    a => a.concat([]),
    a => [].concat(a),
    a => [].concat([], a, []),
    a => a.toReversed(),
    a => a.toSorted(),
    a => a.toSpliced(0, 0),
    a => a.flat(),
    a => [[a]].flat(2),
    a => a.join().split(","),
    a => String(a).split(","),
    a => ((...values) => values)(...a),
];

for (const box of [n => n, n => n + 0.25, n => `${n}`]) {
    const array = [box(1)];
    const state = { readers: 3 };
    inParallel(4, t => {
        if (!t) {
            for (let i = 0; Atomics.load(state, "readers"); ++i) {
                const n = 1 + i * 7 % 40;
                array.splice(0, Infinity, ...new Array(n).fill(box(n)));
            }
            return;
        }
        try {
            for (let i = 0; i < 2000; ++i) {
                const copier = copies[i % copies.length];
                const copy = copier(array);
                if (!copy.length || copy.findIndex(value => Math.floor(value) !== copy.length) >= 0)
                    throw new Error(`${copier} gave ${copy}`);
            }
        } finally {
            Atomics.sub(state, "readers", 1);
        }
    });
}

// So is a typed array that is made from one.
for (const List of [Array, class extends Array { }]) {
    for (const fraction of [0, 0.25]) {
        const contents = [2, 8].map(n => new Array(n).fill(n + fraction));
        const array = List.from(contents[0]);
        const state = { isDone: false };
        inParallel(2, t => {
            if (!t) {
                for (let i = 0; !Atomics.load(state, "isDone"); ++i)
                    array.splice(0, Infinity, ...contents[i & 1]);
                return;
            }
            try {
                for (let i = 0; i < 2000; ++i) {
                    const copy = new Int32Array(array);
                    if (copy.some(value => value !== copy.length))
                        throw new Error(`the constructor gave ${copy}`);
                }
            } finally {
                Atomics.store(state, "isDone", true);
            }
        });
    }
}
