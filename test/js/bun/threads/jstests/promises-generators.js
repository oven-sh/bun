//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");
load("./resources/promises.js", "caller relative");

const count = 3000;

function whenNotExecuting(func) {
    for (;;) {
        try {
            return func();
        } catch (error) {
            if (error?.message !== "Generator is executing")
                throw error;
        }
    }
}

function* numbers(limit) {
    for (let i = 0, boxed = { i }; i < limit; boxed = { i: ++i }) {
        yield i;
        shouldBe(boxed.i, i);
    }
}

// Each value goes to exactly one thread.
for (const iterator of [numbers(count), function* () { yield* numbers(count); }(), numbers(count * 2).filter(i => !(i % 2)).map(i => i / 2)]) {
    const values = inParallel(4, () => {
        const values = [];
        for (let step; !(step = whenNotExecuting(() => iterator.next())).done;)
            values.push(step.value);
        return values;
    });
    shouldBe(values.flat().sort((a, b) => a - b).join(), times(count, i => i).join());
}

// Running on another thread is the same as running further up the stack.
{
    const generator = function* () {
        new Thread(() => {
            for (const method of ["next", "return", "throw"])
                shouldBe(shouldThrow(() => generator[method](), TypeError).message, "Generator is executing");
            fullGC();
        }).join();
        yield 1;
        return 2;
    }();
    shouldBe(generator.next().value, 1);
    edenGC();
    shouldBe(new Thread(() => generator.next().value).join(), 2);

    // A completed generator is never executing.
    inParallel(4, () => {
        for (let i = 0; i < count; ++i)
            assert(generator.next().done);
    });
}

// The body is left once.
{
    const items = times(500, index => {
        const item = { entered: 0, left: 0 };
        item.generator = function* () {
            try {
                ++item.entered;
                for (;;)
                    yield;
            } finally {
                ++item.left;
            }
        }();
        if (index % 2)
            item.generator.next();
        return item;
    });
    inLockstep(4, items, ({ generator }, thread) => {
        if (thread === 3)
            shouldThrow(() => whenNotExecuting(() => generator.throw(new RangeError)), RangeError);
        else
            whenNotExecuting(() => thread ? generator.next() : generator.return());
    });
    for (const item of items) {
        assert(item.entered <= 1);
        shouldBe(item.left, item.entered);
        assert(item.generator.next().done);
    }
}

// A helper closes its iterator once, whether or not it has started.
{
    const items = times(500, () => {
        const item = { closed: 0 };
        item.helper = Iterator.prototype.map.call({ next: () => ({ }), return() { Atomics.add(item, "closed", 1); return { }; } }, value => value);
        return item;
    });
    inLockstep(4, items, ({ helper }, thread) => whenNotExecuting(() => thread ? helper.return() : helper.next()));
    for (const item of items)
        shouldBe(item.closed, 1);
}
