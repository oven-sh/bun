//@ requireOptions("--useJSThreads=1", "--collectContinuously=1", "--useGenerationalGC=0")
load("./resources/harness.js", "caller relative");

// Enough to mark that most threads start in the middle of it. None ends before the last has started, so each gets a new heap.
const ballast = Array.from({ length: 30000 }, (_, i) => ({ i }));
const source = Array.from({ length: 40 }, (_, i) => ({ value: { i } }));
const finish = new Latch;

const threads = source.map((slot, i) => {
    const started = new Latch;
    const thread = new Thread(() => {
        const taken = [Atomics.exchange(slot, "value", null), new Array(3000).fill(i)];
        ballast[i].made = { text: "made by " + i, big: BigInt(i) + 1n };
        started.open();
        finish.wait();
        return taken;
    });
    started.wait();
    return thread;
});
gc();
finish.open();

threads.forEach((thread, i) => {
    const [value, large] = thread.join();
    shouldBe(value.i, i);
    shouldBe(large[2999], i);
    shouldBe(ballast[i].made.text, "made by " + i);
    shouldBe(ballast[i].made.big, BigInt(i + 1));
});
