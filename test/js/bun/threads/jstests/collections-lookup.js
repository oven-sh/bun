//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// get() and has() take no lock. The tables are small and mostly deleted entries, so that they are rehashed all the time.
for (const keyOf of [i => i, i => "key" + i, i => BigInt(i) << 70n]) {
    const keysFrom = start => Array.from({ length: 20 }, (_, i) => keyOf(start + i));
    const passing = keysFrom(20);
    const map = new Map(keysFrom(0).map((key, i) => [key, i])).set("counter", 0);
    const set = new Set(keysFrom(0));
    const writer = { isDone: false };
    inParallel(4, thread => {
        if (!thread) {
            for (let i = 0; i < 30000; ++i) {
                const key = passing[i % 20];
                map.set(key, { key }).set("counter", i).delete(key);
                set.add(key).delete(key);
            }
            Atomics.store(writer, "isDone", true);
            return;
        }
        const stable = keysFrom(0);
        const absent = keysFrom(40);
        for (let i = 0, last = 0; !Atomics.load(writer, "isDone"); i = (i + 1) % 20) {
            shouldBe(map.get(stable[i]), i);
            shouldBe(map.getOrInsert(stable[i], "other"), i);
            assert(map.has(stable[i]) && set.has(stable[i]) && !map.has(absent[i]) && !set.has(absent[i]));

            const now = map.get("counter");
            assert(now >= last, "time travel");
            last = now;

            const key = passing[now % 20];
            shouldBe((map.get(key) ?? { key }).key, key);
        }
    });
}
