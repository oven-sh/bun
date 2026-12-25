//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");
load("./resources/promises.js", "caller relative");

const count = 2000;
const expected = times(count, i => i).join();

async function* numbers() {
    for (let i = 0, boxed = { i }; i < count; boxed = { i: ++i }) {
        if (!(i % 3))
            await null;
        yield i;
        shouldBe(boxed.i, i);
    }
}

const sources = [
    numbers,
    async function* () { yield* numbers(); },
    async function* () { yield* times(count, i => i); },
    async function* () { for await (const i of numbers()) yield i; },
];

// Each value answers exactly one request, and a thread's requests are answered in order.
for (const source of sources) {
    let generator = source();
    const requests = times(4, () => []);
    inLockstep(4, times(count / 4 + 20, i => i), (_, thread) => {
        requests[thread].push(generator.next());
        drainMicrotasks();
    });
    const answers = requests.map(promises => outcomeOf(Promise.all(promises)).value.filter(step => !step.done).map(step => step.value));
    for (const values of answers)
        assert(values.every((value, i) => !i || values[i - 1] < value));
    shouldBe(answers.flat().sort((a, b) => a - b).join(), expected);

    generator = source();
    const loops = inParallel(4, async () => {
        const values = [];
        for await (const value of generator)
            values.push(value);
        return values;
    });
    shouldBe(outcomeOf(Promise.all(loops)).value.flat().sort((a, b) => a - b).join(), expected);
}

// A loop asks for a step just as another thread completes it.
for (const wrap of [promise => [promise], async function* (promise) { yield await promise; }]) {
    const items = times(1000, () => ({ ...Promise.withResolvers(), result: null }));
    inLockstep(2, items, (item, thread, index) => {
        if (thread) {
            for (let i = 0; i < index % 200; ++i) { }
            item.resolve(1);
        } else {
            (async () => {
                let sum = index;
                for await (const value of wrap(item.promise))
                    sum += value;
                item.result = sum;
            })();
        }
        drainMicrotasks();
    });
    items.forEach((item, index) => shouldBe(item.result, index + 1));
}

// Every request is answered and the body is left once, whichever of them comes first.
{
    const items = times(1000, index => {
        const item = { entered: 0, left: 0, answers: 0 };
        item.generator = async function* () {
            try {
                ++item.entered;
                for (;;)
                    yield;
            } finally {
                await null;
                ++item.left;
            }
        }();
        if (index % 2)
            item.generator.next();
        return item;
    });
    drainMicrotasks();
    inLockstep(4, items, (item, thread, index) => {
        const answered = () => Atomics.add(item, "answers", 1);
        for (let i = 0; i < 2; ++i) {
            item.generator[["next", "return", "throw"][(thread + index + i) % 3]]().then(answered, answered);
            drainMicrotasks();
        }
    });
    for (const item of items) {
        assert(item.entered <= 1);
        shouldBe(item.left, item.entered);
        shouldBe(item.answers, 8);
    }
}
