//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// The tables grow and shrink on all threads, and in the collector.
{
    const [map, set] = new Thread(() => [new WeakMap, new WeakSet]).join();
    const kept = inParallel(4, thread => {
        const keys = [];
        for (let i = 0; i < 10000; ++i) {
            const key = i % 7 ? { } : Symbol();
            map.set(key, { key, thread });
            set.add(key);
            shouldBe(map.get(key).key, key);
            if (!(i % 10))
                keys.push(key);
            else if (i % 3)
                assert(map.delete(key) && set.delete(key));
            if (i % 4000 === thread * 1000)
                edenGC();
        }
        return keys;
    });
    fullGC();
    kept.forEach((keys, thread) => {
        for (const key of keys) {
            shouldBe(map.get(key).thread, thread);
            assert(set.has(key));
        }
    });
}

// A chain in which table, key and value are in three different heaps at every link.
{
    const length = 90;
    const parts = inParallel(3, () => ({ map: new WeakMap, nodes: Array.from({ length: length + 1 }, (_, i) => ({ i })) }));
    const mapAt = i => parts[(i + 2) % 3].map;
    const nodeAt = i => parts[i % 3].nodes[i];
    for (let i = 0; i < length; ++i)
        mapAt(i).set(nodeAt(i), nodeAt(i + 1));
    let node = nodeAt(0);
    for (const part of parts)
        part.nodes = null;
    edenGC();
    fullGC();
    for (let i = 0; i < length; ++i) {
        node = mapAt(i).get(node);
        shouldBe(node.i, i + 1);
    }
}

// A value goes with its key.
{
    const map = new WeakMap;
    const values = new Thread(() => Array.from({ length: 1000 }, () => {
        const value = { key: { } };
        map.set(value.key, value);
        return new WeakRef(value);
    })).join();
    fullGC();
    assert(values.filter(value => value.deref()).length < 10);
}

// Young entries of an old table whose own thread does not run.
{
    const made = new Latch;
    const done = new Latch;
    let map;
    const owner = new Thread(() => {
        map = new WeakMap;
        made.open();
        done.wait();
    });
    made.wait();
    fullGC();
    const kept = [];
    for (let round = 0; round < 5; ++round) {
        for (let i = 0; i < 2000; ++i) {
            const key = { };
            assert(!map.has(key), "the entry of a dead key at the same address");
            map.set(key, { index: kept.length });
            if (!(i % 10))
                kept.push(key);
        }
        edenGC();
    }
    done.open();
    owner.join();
    kept.forEach((key, index) => shouldBe(map.get(key).index, index));
}
