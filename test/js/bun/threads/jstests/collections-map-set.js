//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const threads = 4;

// No write is lost while the table grows and shrinks.
for (const keyOf of [i => i, i => i + 0.5, i => "key" + i, i => BigInt(i) << 70n]) {
    const count = 3000;
    const map = new Map;
    const set = new Set;
    inParallel(threads, thread => {
        for (let i = thread; i < count * threads; i += threads) {
            map.set(keyOf(i), { i });
            set.add(keyOf(i));
        }
        for (let i = thread; i < count * threads; i += threads) {
            shouldBe(map.get(keyOf(i)).i, i);
            assert(set.has(keyOf(i)));
            if (i % 15)
                assert(map.delete(keyOf(i)) && set.delete(keyOf(i)));
        }
    });
    shouldBe(map.size, count * threads / 15);
    shouldBe(set.size, map.size);
}

// Nor is the first one, which makes the storage.
{
    const maps = Array.from({ length: 3000 }, () => new Map);
    inParallel(threads, thread => {
        for (const map of maps)
            thread % 2 ? map.set(thread, 0) : map.getOrInsertComputed(thread, () => 0);
    });
    for (const map of maps)
        shouldBe(map.size, threads);
}

// One thread inserts a key, and one deletes it.
for (const map of [new Map, new WeakMap]) {
    const keys = Array.from({ length: 5000 }, () => ({ }));
    const sum = counts => counts.reduce((a, b) => a + b);
    shouldBe(sum(inParallel(threads, thread => keys.filter(key => map.getOrInsert(key, thread) === thread).length)), keys.length);
    shouldBe(sum(inParallel(threads, () => keys.filter(key => map.delete(key)).length)), keys.length);
}

// A callback does not keep other threads out.
{
    const key = { };
    for (const map of [new Map, new WeakMap]) {
        shouldBe(map.getOrInsertComputed(key, () => new Thread(() => {
            for (let i = 0; i < 100; ++i)
                map.set({ }, i);
            return map.set(key, "inner") && "outer";
        }).join()), "outer");
        shouldBe(map.get(key), "outer");
    }

    const set = new Set([0]);
    const grow = value => new Thread(() => value < 20 ? !!set.add(value + 1) : true).join();
    set.forEach(grow);
    shouldBe(set.size, 21);
    set.clear();
    assert(set.add(0).isSubsetOf({ size: Infinity, has: grow, keys() { } }));
    shouldBe(set.size, 21);
}
