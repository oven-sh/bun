//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const threads = 4;
const count = 1500;
const shapes = [
    { box: n => n, unbox: v => v },
    { box: n => n + 0.5, unbox: v => v - 0.5 },
    { box: n => ({ n }), unbox: v => v.n },
];

function shouldBeEachOnce(numbers, total) {
    shouldBe(numbers.length, total);
    Int32Array.from(numbers).sort().forEach((n, i) => shouldBe(n, i));
}

for (const { box, unbox } of shapes) {
    // Each push sees a length of its own.
    const pushed = [];
    const lengths = inParallel(threads, t => Array.from({ length: count }, (_, i) => pushed.push(box(t * count + i)) - 1));
    shouldBeEachOnce(lengths.flat(), threads * count);
    shouldBeEachOnce(pushed.map(unbox), threads * count);

    // Whatever goes in comes out once.
    const queue = [];
    const add = [(a, b) => queue.push(a, b), (a, b) => queue.unshift(a, b), (a, b) => queue.splice(1, 0, a, b)];
    const take = [() => queue.pop(), () => queue.shift(), () => queue.splice(0, 1)[0], () => queue.reverse().pop()];
    const taken = inParallel(threads, t => {
        const mine = [];
        for (let i = 0; i < count; i += 2) {
            add[i % add.length](box(t * count + i), box(t * count + i + 1));
            mine.push(unbox(take[(i / 2 + t) % take.length]()));
            if (i % 16)
                mine.push(unbox(take[t % take.length]()));
        }
        return mine;
    });
    shouldBeEachOnce(taken.flat().concat(queue.map(unbox)), threads * count);
}

// A sort without a comparator loses nothing that is added meanwhile.
const sorted = [];
inParallel(threads, t => {
    for (let i = 0; i < 100; ++i) {
        sorted.unshift(t * 100 + i);
        sorted.sort();
    }
});
shouldBeEachOnce(sorted, threads * 100);
