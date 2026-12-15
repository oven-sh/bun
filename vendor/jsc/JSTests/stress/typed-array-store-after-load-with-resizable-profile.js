//@ requireOptions("--useConcurrentJIT=0")

// store() is inlined into increment(), where the array is known not to be resizable. The profile of store() has seen resizable arrays.
function store(array, index, value)
{
    array[index] = value;
}

function increment(array, index)
{
    if (array.constructor !== Int32Array)
        throw new Error("bad constructor");
    let value = array[index];
    store(array, index, value + 1);
    return value;
}
noInline(increment);

const resizable = new Int32Array(new ArrayBuffer(32, { maxByteLength: 64 }));
for (let i = 0; i < testLoopCount; ++i)
    store(resizable, i & 7, i);

const fixed = new Int32Array(8);
for (let i = 0; i < testLoopCount; ++i) {
    let value = increment(fixed, i & 7);
    if (value !== i >> 3)
        throw new Error("bad value: " + value + " at " + i);
}
