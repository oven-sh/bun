//@ skip if !$isWasmPlatform
//@ runDefault("--useDollarVM=1", "--helperThreadPoolTargetCapacity=4", "--numberOfGCMarkers=5", "--numberOfWasmCompilerThreads=4")

// A thread that sleeps with a collection of its heap under way leaves the marking helpers of that collection with nothing to
// do: only it can end the collection. The helpers are threads of the pool that every heap and every compiler of the process
// shares, so they do not wait for it (SlotVisitor::drainFromShared). Here an agent sleeps in Atomics.wait() with four helpers,
// which is all that the pool may run at once. The helpers give their threads back, and then a collection of the main heap
// has helpers and a module is compiled by more than one thread of the pool.
//
// The agent sleeps twice. The first time it has the conn of its collection. The second time its collector thread has it, and
// gives it to the agent when the helpers have nothing left to mark: the collector thread cannot stop a thread that sleeps
// with its heap access.

function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(what + ": " + actual + ", expected " + expected);
}

function waitUntil(isTrue, what) {
    for (let turns = 0; !isTrue(); turns++) {
        if (turns > 10000)
            throw new Error("never: " + what + ". The pool: " + JSON.stringify($vm.helperThreadPoolStatistics()));
        $.agent.sleep(1);
    }
}

const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while (n >>>= 7); return r; };

// Many functions, so that the compile is work for several threads.
function moduleOfManyFunctions(functions, operations) {
    const body = [0, 32, 0];
    for (let i = 0; i < operations; i++)
        body.push(65, ...leb(i % 60), 106);
    body.push(11);
    const entry = Uint8Array.from([...leb(body.length), ...body]);
    const count = leb(functions);
    const section = (id, payload) => [id, ...leb(payload.length), ...payload];
    const head = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 96, 1, 127, 1, 127]), ...section(3, [...count, ...new Array(functions).fill(0)]), 10, ...leb(count.length + functions * entry.length), ...count];
    const bytes = new Uint8Array(head.length + functions * entry.length);
    bytes.set(head, 0);
    for (let i = 0, at = head.length; i < functions; i++, at += entry.length)
        bytes.set(entry, at);
    return bytes;
}

const pool = () => $vm.helperThreadPoolStatistics();
const capacity = 4;
shouldBe(pool().capacity, capacity, "the capacity of the pool");
shouldBe(pool().Wasm.peakRunning, 0, "threads of the pool that have compiled a module");

const sleeps = 0;
const wakes = 1;
const state = new Int32Array(new SharedArrayBuffer(8));
$.agent.start(`
    $.agent.receiveBroadcast(buffer => {
        const state = new Int32Array(buffer);
        const keep = [];
        const grow = () => {
            for (let n = 0; n < 4; n++)
                keep.push(new Map(Array.from({ length: 20000 }, (_, i) => [i, { k: "v" + i + n, a: [i] }])));
        };
        grow();
        let wasUnderWayThroughFirstSleep;
        for (let sleep = 1; sleep <= 2; sleep++) {
            // A full collection that is asked for here comes back under way where marking takes longer than the
            // collector's first turn. The time of all collections grows when one ends: a collection that ends before
            // this thread sleeps is tried again with more to mark.
            let time;
            for (;;) {
                time = $vm.totalGCTime();
                $vm.gcSweepAsynchronously();
                // A thread that gives its heap access away gives the conn to its collector thread.
                if (sleep === 2)
                    flashHeapAccess();
                if ($vm.totalGCTime() === time)
                    break;
                grow();
            }
            // Nothing is allocated from here to the sleep, so this thread does not look at its collection again before it.
            Atomics.store(state, ${sleeps}, sleep);
            Atomics.wait(state, ${wakes}, sleep - 1);
            const wasUnderWay = $vm.totalGCTime() === time;
            if (sleep === 1) {
                wasUnderWayThroughFirstSleep = wasUnderWay;
                // Ends the collection of the first sleep.
                fullGC();
            } else
                $.agent.report(wasUnderWayThroughFirstSleep + "," + wasUnderWay);
        }
        $.agent.leaving();
    });
`);
$.agent.broadcast(state.buffer);

// Enough in the main heap for its collections to last until helpers come.
globalThis.live = Array.from({ length: 100000 }, (_, i) => ({ i, a: [i] }));

function waitUntilAgentSleepsWithoutHelpers(sleep) {
    waitUntil(() => Atomics.load(state, sleeps) === sleep, "the agent asks for a collection and sleeps");
    // No collection of the main heap is under way behind fullGC(), so the helpers that the pool has are the agent's.
    fullGC();
    waitUntil(() => !pool().GC.running && !pool().GC.demand, "the helpers of the agent's collection give their threads back in sleep " + sleep);
}

try {
    waitUntilAgentSleepsWithoutHelpers(1);

    // A collection of another heap has helpers.
    const tasks = pool().GC.tasks;
    for (let collections = 1; pool().GC.tasks === tasks; collections++) {
        if (collections > 100)
            throw new Error("no helper came to " + (collections - 1) + " collections of the main heap");
        fullGC();
    }

    // More than the one thread that is the minimum of its class compiles a module.
    const bytes = moduleOfManyFunctions(300, 1500);
    for (let compiles = 1; pool().Wasm.peakRunning < 2; compiles++) {
        if (compiles > 100)
            throw new Error("one thread of the pool at a time compiled " + (compiles - 1) + " modules");
        new WebAssembly.Module(bytes);
    }

    Atomics.store(state, wakes, 1);
    Atomics.notify(state, wakes);
    waitUntilAgentSleepsWithoutHelpers(2);
} finally {
    Atomics.store(state, wakes, 2);
    Atomics.notify(state, wakes);
}

let report;
while (!(report = $.agent.getReport()))
    $.agent.sleep(1);
shouldBe(report, "true,true", "the collections of the agent were under way through its two sleeps");
