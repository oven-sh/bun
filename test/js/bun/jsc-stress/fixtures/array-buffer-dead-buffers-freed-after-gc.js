// @bun
//@ requireOptions("--parallelArrayBufferSweepThreshold=2048")

function fill(view, seed) {
    for (let i = 0; i < view.length; ++i)
        view[i] = (i + seed) & 0xff;
}

function check(view, seed) {
    for (let i = 0; i < view.length; ++i) {
        if (view[i] !== ((i + seed) & 0xff))
            throw new Error("bad byte " + i + " for seed " + seed);
    }
}

function structuredCloneLikeTransfer(buffer) {
    let copy = buffer.transfer();
    if (buffer.byteLength !== 0 || !buffer.detached)
        throw new Error("transfer should detach");
    new Uint8Array(copy).fill(3);
}

let survivors = [];
for (let round = 0; round < 6; ++round) {
    for (let i = 0; i < 1200; ++i) {
        let size = (i * 37 + round) % 257;
        let buffer = new ArrayBuffer(size);
        let bytes = new Uint8Array(buffer);
        fill(bytes, i + round);
        if (i % 200 === 0)
            survivors.push({ bytes: new Uint8Array(buffer.slice(0)), seed: i + round, size });
        if (size >= 8 && i % 5 === 0) {
            let dataView = new DataView(buffer);
            dataView.setFloat64(0, dataView.getFloat64(0, true), false);
        }
        if (i % 7 === 0)
            structuredCloneLikeTransfer(buffer);
        if (i % 11 === 0) {
            let shared = new SharedArrayBuffer(size + 1);
            new Uint8Array(shared)[0] = 1;
        }
        if (i % 19 === 0) {
            let resizable = new ArrayBuffer(16, { maxByteLength: 64 });
            new Uint8Array(resizable)[0] = round & 0xff;
            resizable.resize(32);
        }
    }
    if (round === 2 || round === 5)
        edenGC();
    if (round === 5)
        fullGC();
}

// Exercise ArrayBuffer::createAdopted() and parallel sweeping of adopted buffers.
for (let i = 0; i < 2400; ++i) {
    let view = new Uint8Array(2048);
    view[0] = i & 0xff;
    let adopted = view.buffer;
    if (adopted.byteLength !== 2048)
        throw new Error("bad adopted length");
}
edenGC();

// Exercise parallel deletion of ArrayBuffers whose JSArrayBuffer wrappers die in the same collection.
let keptViews = [];
for (let i = 0; i < 2400; ++i) {
    let view = new Uint8Array(new ArrayBuffer(32));
    view[0] = i & 0xff;
    keptViews.push(view);
}
fullGC();
for (let i = 0; i < keptViews.length; ++i) {
    let view = keptViews[i];
    if (view[0] !== (i & 0xff) || view.buffer.byteLength !== 32)
        throw new Error("bad kept view " + i);
}
keptViews = null;
fullGC();

// Exercise serial fallback for an ArrayBuffer whose detaching watchpoint set is inflated by JIT.
function makeWatchedReader() {
    let watched = new Uint8Array(new ArrayBuffer(64));
    watched[0] = 42;
    function readWatched() {
        return watched[0];
    }
    for (let i = 0; i < testLoopCount; ++i) {
        if (readWatched() !== 42)
            throw new Error("bad watched byte");
    }
}
makeWatchedReader();
for (let i = 0; i < 2400; ++i)
    new ArrayBuffer(16);
fullGC();

for (let { bytes, seed, size } of survivors) {
    if (bytes.length !== size || bytes.buffer.byteLength !== size)
        throw new Error("bad length");
    check(bytes, seed);
}
