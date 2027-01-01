//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const stable = Array.from({ length: 40 }, (_, i) => i);
const everything = { size: Infinity, has: () => true, keys() { } };
const nothing = { size: Infinity, has: () => false, keys() { } };

function collect(walk) {
    const keys = [];
    walk(key => keys.push(key));
    return keys;
}

function keyOfEntry([key, value]) {
    shouldBe(value.key, key);
    return key;
}

const walks = [
    map => collect(add => map.forEach((value, key) => add(keyOfEntry([key, value])))),
    map => collect(add => { for (const entry of map) add(keyOfEntry(entry)); }),
    map => [...map].map(keyOfEntry),
    map => [...new Map(map)].map(keyOfEntry),
    map => [...new Set(map)].map(keyOfEntry),
    map => Array.from(map.keys()),
    map => Array.from(map.values()).map(value => value.key),
    map => map.keys().toArray(),
    (_, set) => collect(add => set.forEach(add)),
    (_, set) => collect(add => { for (const key of set) add(key); }),
    (_, set) => collect(add => set.isSubsetOf({ ...everything, has: add })),
    (_, set) => [...set],
    (_, set) => [...new Set(set)],
    (_, set) => Array.from(set),
    (_, set) => Array.from(set.values()),
    (_, set) => new AggregateError(set).errors,
    (_, set) => [...new Set().union(set)],
    (_, set) => [...set.intersection(set)],
    (_, set) => [...set.intersection(everything)],
    (_, set) => [...set.difference(new Set)],
    (_, set) => [...set.difference(nothing)],
    (_, set) => [...new Set().symmetricDifference(set)],
];

function walkWhile(change, check) {
    const map = new Map;
    const set = new Set;
    const add = key => {
        map.set(key, { key });
        set.add(key);
    };
    for (const key of stable) {
        add("gap" + key);
        add(key);
    }
    inParallel(5, thread => {
        if (thread < 2) {
            for (let i = 0; i < 8000; ++i)
                change(map, set, add, i, thread);
            return;
        }
        for (let i = 0; i < 12; ++i) {
            for (const walk of walks)
                check(walk(map, set));
        }
    });
}

// The entries that stay are each seen once, in order.
const seesStable = keys => shouldBe(keys.filter(Number.isInteger).join(), stable.join());
walkWhile(() => { }, seesStable);
walkWhile((map, set, add, i, thread) => {
    const keyOf = i => thread ? i + 0.5 : "gap" + i;
    add(keyOf(i + 40));
    map.delete(keyOf(i));
    set.delete(keyOf(i));
}, seesStable);

// The type of the array that takes the keys keeps changing.
walkWhile((map, set, add, i, thread) => {
    if (!(i % 20)) {
        map.clear();
        set.clear();
    }
    add(i % 20 < 18 ? i : thread ? i + 0.5 : "key" + i);
}, keys => {
    for (const key of keys)
        assert(key >= 0 || /^(key|gap)\d+$/.test(key));
});

// Threads that share an iterator divide the entries among them.
const keys = Array.from({ length: 3000 }, (_, i) => i);
for (let round = 0; round < 6; ++round) {
    const collection = round % 2 ? new Set(keys) : new Map(keys.map(key => [key, key]));
    const iterator = collection.keys();
    const parts = inParallel(4, thread => collect(add => {
        for (const key of iterator) {
            add(key);
            collection.delete(key);
            if (!thread && key > 2500)
                Array.from(iterator).forEach(add);
        }
    }));
    shouldBe(parts.flat().sort((a, b) => a - b).join(), keys.join());
}
