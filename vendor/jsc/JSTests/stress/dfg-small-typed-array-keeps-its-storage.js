//@ runDefault("--useConcurrentJIT=0")
//@ runDefault("--useConcurrentJIT=0", "--useFTLJIT=0")

// A typed array of up to 1,000 elements has no ArrayBuffer until a program asks for it. Then the butterfly of the view refers to the ArrayBuffer.
// Optimized code that reads a typed array that it knows does not make one.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

const butterflyOf = view => describe(view).match(/with butterfly ([^\s(]+|\(nil\))/)[1];

const readers = [
    view => `let sum = 0; for (let i = 0; i < ${view}.length; ++i) sum += ${view}[i]; return sum;`,
    view => `let sum = 0; for (const value of ${view}) sum += value; return sum;`,
    view => `return ${view}[3] + ${view}.length + ${view}.byteLength + ${view}.byteOffset;`,
    view => `return ${view}.at(1) + (${view}[1000] === undefined);`,
];

// Every type meets every reader. The two lengths take turns.
["Int8Array", "Uint8ClampedArray", "Int16Array", "Uint32Array", "Float32Array", "Float64Array"].forEach((type, typeIndex) => {
    readers.forEach((reader, readerIndex) => {
        const length = (typeIndex + readerIndex) % 2 ? 1000 : 16;
        const read = new Function(`const view = new ${type}(${length}); view.fill(1); return [view, function () { ${reader("view")} }];`);
        const [view, hot] = read();
        const before = butterflyOf(view);
        const expected = hot();
        for (let i = 0; i < testLoopCount * 16 / length; ++i)
            shouldBe(hot(), expected, "sum");
        shouldBe(butterflyOf(view), before, `${type}(${length}) after ${hot}`);
        // The program asks.
        shouldBe(view.buffer.byteLength, view.byteLength, "byteLength");
        shouldBe(butterflyOf(view) === before, false, "the storage after .buffer");
        shouldBe(hot(), expected, "sum after .buffer");
    });
});
