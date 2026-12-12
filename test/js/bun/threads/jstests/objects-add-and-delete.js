//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// No addition is lost, and no value ends up under another name.
for (const perThread of [1, 3, 20, 200]) {
    const makers = [() => ({ }), () => [1, 2], () => function () { }, () => Object.create(null), () => new Error, () => new Map];
    const objects = Array.from({ length: 1200 / perThread }, (_, i) => makers[i % makers.length]());
    inParallel(4, thread => {
        for (const object of objects) {
            for (let i = 0; i < perThread; ++i)
                object[`p${thread}_${i}`] = `p${thread}_${i}`;
        }
    });
    for (const object of objects) {
        const keys = Object.keys(object).filter(key => key[0] === "p");
        shouldBe(keys.length, 4 * perThread);
        for (const key of keys)
            shouldBe(object[key], key);
    }
}

// The same through inline caches, while a store to an existing property races with the growth of the storage.
{
    const objects = Array.from({ length: 5000 }, () => Object.assign([], { count: 0 }));
    const steps = [
        o => { o.a = "a"; o.b = "b"; o.c = "c"; },
        o => { o.d = "d"; o.e = "e"; o.f = "f"; },
        o => { o.g = "g"; o.h = "h"; o.i = "i"; },
        o => { o.count++; o.count++; o.count++; },
    ];
    inParallel(4, thread => objects.forEach(steps[thread]));
    for (const o of objects)
        shouldBe(o.a + o.b + o.c + o.d + o.e + o.f + o.g + o.h + o.i + o.count, "abcdefghi3");
}

// A deleted property's slot is reused. Reading through the heir flattens the dictionary.
{
    const box = { object: { fixed: 1 } };
    inParallel(4, thread => {
        const name = "abcd"[thread];
        for (let i = 0; i < 4000; ++i) {
            if (!thread && !(i % 100))
                box.object = { fixed: 1 };
            const object = box.object;
            const reader = i & 1 ? object : Object.create(object);
            object[name] = name;
            shouldBe(reader[name], name);
            shouldBe(reader.a ?? "a", "a");
            shouldBe(reader.b ?? "b", "b");
            shouldBe(reader["abcd"[i & 3]] ?? "abcd"[i & 3], "abcd"[i & 3]);
            shouldBe(reader.fixed, 1);
            assert(delete object[name]);
            assert(!(name in reader));
            reader["own" + thread] = i;
        }
    });
}
