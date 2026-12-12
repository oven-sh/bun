// Calls func(item, thread, index) for each item on every thread, and keeps the threads at the same item. Returns results[thread][item].
function inLockstep(count, items, func)
{
    const state = { arrivals: 0 };
    return inParallel(count, thread => items.map((item, index) => {
        Atomics.add(state, "arrivals", 1);
        // The wait is bounded, so that a machine with few cores only makes the test less sharp.
        for (let spins = 0; state.arrivals < (index + 1) * count && spins < 2000; ++spins) { }
        return func(item, thread, index);
    }));
}

// Makes that many items, and has four threads call func(item, thread, index) on each. Returns [item, results[thread]] for each.
function raceOnEach(count, make, func)
{
    const items = Array.from({ length: count }, (_, index) => make(index));
    const results = inLockstep(4, [...items.keys()], (index, thread) => func(items[index], thread, index));
    return items.map((item, index) => [item, results.map(ofThread => ofThread[index])]);
}

function shouldAllBe(values, expected)
{
    for (const value of values)
        shouldBe(value, expected);
}
