//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// The first copy of an object sets a flag in its structure, which the objects of the other threads have too.
const make = index => [0, 1, 2, 3].map(() => ({ ["key" + index]: 1 }));
for (const [, results] of raceOnEach(1000, make, (objects, thread, index) => ({ ...objects[thread] })["key" + index]))
    shouldAllBe(results, 1);
