//@ runDefault("--useRegExpJIT=0")
//@ runDefault("--useRegExpJIT=0", "--validateRegExpFlatProgram=1")

// The collector counts the memory of the bytecode that a RegExp holds.

function heapSize() {
    fullGC();
    return gcHeapSize();
}

const count = Math.max(testLoopCount / 50, 100);
const regExps = [];
for (let i = 0; i < count; ++i)
    regExps.push(new RegExp("^[\\p{L}_]+-" + i + "$", "u"));
const sizeWithoutBytecode = heapSize();

for (let i = 0; i < count; ++i) {
    if (!regExps[i].test("äöü-" + i))
        throw new Error("no match: " + regExps[i]);
}
const sizeOfBytecode = heapSize() - sizeWithoutBytecode;

// The ranges of \p{L} alone take more than this.
if (sizeOfBytecode < count * 2000)
    throw new Error("the bytecode of " + count + " regular expressions counts as " + sizeOfBytecode + " bytes");
