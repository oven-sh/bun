//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// A property that changes kind is always seen as one kind or the other.
for (const padding of [0, 200]) {
    const make = () => {
        const holder = { x: "data" };
        for (let i = 0; i < padding; ++i)
            holder["p" + i] = i;
        return holder;
    };
    const descriptors = [
        { get() { return "accessor"; }, set(value) { }, configurable: true },
        { value: "data", writable: true, configurable: true },
        { value: "data", writable: false, configurable: true },
    ];
    const check = value => assert(value === "data" || value === "accessor");
    const box = { holder: make() };
    const key = "x";
    inParallel(4, thread => {
        for (let i = 0; i < 4000; ++i) {
            if (!thread && !(i % 100))
                box.holder = make();
            const holder = box.holder;
            if (thread < 2)
                Object.defineProperty(holder, "x", descriptors[i % 3]);
            const heir = Object.create(holder);
            check(holder.x);
            check(holder[key]);
            check(heir.x);
            holder.x = "data";
            heir.x = "data";
            Reflect.set({ }, "x", "data", holder);
        }
    });
}

// One of the threads that define a permanent property succeeds.
{
    const objects = Array.from({ length: 3000 }, () => ({ }));
    const results = inParallel(4, thread => objects.map(object => Reflect.defineProperty(object, "x", { value: thread })));
    objects.forEach((object, i) => results.forEach((result, thread) => shouldBe(result[i], object.x === thread)));
}

// Nothing changes once an object is frozen.
{
    const box = { object: { x: 0 }, done: false };
    const frozen = [];
    inParallel(4, thread => {
        if (thread) {
            for (let i = 0; !box.done; ++i) {
                const object = box.object;
                object.x = i;
                Reflect.set({ }, "y", i, object);
                delete object.y;
            }
            return;
        }
        for (let i = 0; i < 3000; ++i) {
            const object = box.object;
            box.object = { x: 0 };
            Object.freeze(object);
            frozen.push({ object, x: object.x, y: object.y });
        }
        box.done = true;
    });
    for (const { object, x, y } of frozen) {
        shouldBe(object.x, x);
        shouldBe(object.y, y);
    }
}
