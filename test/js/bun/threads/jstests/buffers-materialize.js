//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// A typed array gets its ArrayBuffer when one is first asked for. Stores that race with that are kept.
for (const length of [1, 64, 1000, 1001]) {
    const arrays = Array.from({ length: 200 }, () => new Int32Array(length));
    const buffers = inParallel(4, thread => arrays.map((array, index) => {
        for (let i = 0; i < 5; ++i)
            Atomics.add(array, length - 1, 1);
        array["p" + thread] = index;
        const buffer = (thread & 1 ? array.subarray(0) : array).buffer;
        for (let i = 0; i < 5; ++i)
            Atomics.add(array, length - 1, 1);
        return buffer;
    }));
    arrays.forEach((array, index) => {
        shouldBe(new Int32Array(array.buffer)[length - 1], 40);
        for (let thread = 0; thread < 4; ++thread) {
            shouldBe(buffers[thread][index], array.buffer);
            shouldBe(array["p" + thread], index);
        }
    });
}

// The bytes outlive the array that they were allocated for, whichever thread has what is left.
const holders = [
    [array => array.buffer, buffer => new Uint8Array(buffer)[9]],
    [array => array.subarray(8), view => view[1]],
    [array => new DataView(array.buffer, 4), view => view.getUint8(5)],
    [array => array.buffer.transfer(), buffer => new Uint8Array(buffer)[9]],
];
for (const length of [16, 2000]) {
    for (const ageFirst of [false, true]) {
        let arrays = Array.from({ length: 400 }, (_, i) => new Uint8Array(length).fill(i % 200));
        if (ageFirst)
            fullGC();
        const held = new Thread(() => arrays.map((array, i) => holders[i % 4][0](array))).join();
        arrays = null;
        for (const collect of [edenGC, fullGC, edenGC]) {
            collect();
            for (let i = 0; i < 1000; ++i)
                new Uint8Array(length).fill(255);
            held.forEach((holder, i) => shouldBe(holders[i % 4][1](holder), i % 200));
        }
    }
}
