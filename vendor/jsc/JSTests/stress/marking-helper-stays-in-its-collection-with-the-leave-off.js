//@ runDefault("--useDollarVM=1", "--helperThreadPoolTargetCapacity=4", "--numberOfGCMarkers=5", "--gcHelpersLeaveWhenConductorIsAway=0", "--gcHelpersLeaveDelayMS=0")

// With --gcHelpersLeaveWhenConductorIsAway=0 a marking helper stays in its collection until the collection ends, as
// upstream has it: no task of a helper ends without work, and no collection takes more tasks of the pool of helper threads
// than it has helpers. stress/marking-helper-comes-back-to-its-collection.js is the same loop with the option on, where
// most collections take more.

const pool = () => $vm.helperThreadPoolStatistics();
const helpers = 4;
if (pool().capacity !== helpers)
    throw new Error("the capacity of the pool: " + pool().capacity + ", expected " + helpers);

globalThis.live = Array.from({ length: 100000 }, (_, i) => ({ i, a: [i] }));
fullGC();
for (let collections = 1; collections <= 20; collections++) {
    const tasks = pool().GC.tasks;
    fullGC();
    if (pool().GC.tasks - tasks > helpers)
        throw new Error("collection " + collections + " took " + (pool().GC.tasks - tasks) + " tasks of the pool for " + helpers + " helpers");
}
if (pool().GC.tasksWithNoWork)
    throw new Error(pool().GC.tasksWithNoWork + " helpers left their collections");
