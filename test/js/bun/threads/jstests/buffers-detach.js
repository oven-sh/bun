//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// One thread wins the transfer, and it gets every store that succeeded.
for (const make of [() => new Int32Array(4), () => new Int32Array(1 << 16), () => new Int32Array(new ArrayBuffer(16, { maxByteLength: 64 }))]) {
    for (const transfer of [buffer => buffer.transfer(), buffer => buffer.transfer(8), buffer => buffer.transferToFixedLength(32)]) {
        const array = make();
        const results = inParallel(4, thread => {
            const result = { added: 0 };
            try {
                for (; thread > 1 || result.added < 500; ++result.added)
                    Atomics.add(array, 1, 1);
                result.buffer = transfer(array.buffer);
            } catch (error) {
                assert(error instanceof TypeError, String(error));
            }
            return result;
        });
        const winners = results.filter(result => result.buffer);
        shouldBe(winners.length, 1);
        shouldBe(new Int32Array(winners[0].buffer)[1], results.reduce((sum, result) => sum + result.added, 0));
    }
}

// The views of every thread are detached, whether or not a collection came in between.
for (const collect of [() => { }, edenGC, fullGC]) {
    const buffer = new ArrayBuffer(4096);
    const views = inParallel(3, () => Array.from({ length: 50 }, (_, i) => new Uint8Array(buffer, i).subarray(1))).flat();
    const dataView = new Thread(() => new DataView(buffer)).join();
    collect();
    new Thread(() => buffer.transfer(0)).join();
    for (const view of views) {
        shouldBe(view.length, 0);
        shouldBe(view[0], undefined);
    }
    shouldThrow(() => dataView.getInt8(0), TypeError);
}

// Built-ins never see memory that has been unmapped.
const size = 1 << 17;
const operations = [
    array => array.fill(7),
    array => assert([7, 0, undefined].includes(array[size - 1])),
    array => { array[size - 1] = 7; },
    array => array.slice(),
    array => array.toReversed(),
    array => array.sort(),
    array => shouldBe(array.indexOf(1), -1),
    array => array.copyWithin(0, 100),
    array => array.with(-1, 0),
    array => array.toHex(),
    array => array.buffer.slice(1),
    array => new Int8Array(array),
    array => new DataView(array.buffer).getFloat64(size - 8),
    array => array.subarray(-20).forEach(value => assert(!value || value === 7)),
    array => [...array.subarray(-20)],
];
const state = { array: new Uint8Array(new ArrayBuffer(size, { maxByteLength: size })), done: false };
inParallel(3, thread => {
    if (!thread) {
        for (let i = 0; i < 20; ++i) {
            const { buffer } = state.array;
            buffer.resize(1);
            buffer.resize(size);
            state.array = new Uint8Array(new ArrayBuffer(size, { maxByteLength: size }), 0, i & 1 ? size : undefined);
            buffer.transferToFixedLength(0);
        }
        Atomics.store(state, "done", true);
    }
    for (let i = thread * 7; !Atomics.load(state, "done"); ++i) {
        try {
            operations[i % operations.length](state.array);
        } catch (error) {
            assert(error instanceof TypeError || error instanceof RangeError, String(error));
        }
    }
});

// A transfer has the length of the last resize that succeeded.
for (let round = 0; round < 100; ++round) {
    const buffer = new ArrayBuffer(0, { maxByteLength: 200 });
    const [resized, transferred] = inParallel(2, thread => {
        if (thread) {
            while (!buffer.byteLength) { }
            return (round & 1 ? buffer.transfer() : buffer.transferToFixedLength()).byteLength;
        }
        let length = 0;
        try {
            for (; length < 200; ++length)
                buffer.resize(length + 1);
        } catch (error) {
            assert(error instanceof TypeError, String(error));
        }
        return length;
    });
    shouldBe(transferred, resized);
}
