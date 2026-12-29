// @bun
function shouldBeArray(actual, expected, message) {
    if (actual.length !== expected.length)
        throw new Error(message + ": expected length " + expected.length + " but got " + actual.length);
    for (let i = 0; i < expected.length; ++i) {
        if (!Object.is(actual[i], expected[i]))
            throw new Error(message + ": expected " + expected[i] + " at " + i + " but got " + actual[i]);
    }
}

let constructors = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array];
let bigIntConstructors = [BigInt64Array, BigUint64Array];
let values = [0, -0, 1, -1, 0.5, 1.5, 2.5, -0.5, 127, 128, 129, 254.5, 255, 256, -128, -129, 32767, 32768, 65535, 65536, -32769, 2147483647, 2147483648, 4294967295, 4294967296, -2147483649, 1e10, 1e20, 1e300, 1e-320, NaN, Infinity, -Infinity];
let bigIntValues = [0n, 1n, -1n, 0x7fffffffffffffffn, 0x8000000000000000n, 0xffffffffffffffffn];

function fill(array, values) {
    for (let i = 0; i < array.length; ++i)
        array[i] = values[i % values.length];
    return array;
}

function test(Destination, Source, values) {
    let name = Source.name + " to " + Destination.name;

    for (let length of [0, 1, 7, 16, 33, 100]) {
        let source = fill(new Source(length), values);
        let converted = new Destination(length);
        for (let i = 0; i < length; ++i)
            converted[i] = source[i];

        shouldBeArray(new Destination(source), converted, name + " constructor");

        let destination = new Destination(length + 5);
        destination.set(source, 3);
        let expected = new Destination(length + 5);
        for (let i = 0; i < length; ++i)
            expected[i + 3] = converted[i];
        shouldBeArray(destination, expected, name + " set");
    }

    // set() copies as if the source was cloned first, even when the two arrays share memory.
    for (let Buffer of [ArrayBuffer, SharedArrayBuffer]) {
        for (let [destinationOffset, sourceOffset] of [[0, 0], [0, 8], [8, 0], [0, 64], [64, 0], [0, 512], [512, 0]]) {
            let buffer = new Buffer(1024);
            let source = fill(new Source(buffer, sourceOffset, 50), values);
            let destination = new Destination(buffer, destinationOffset, 50);
            let expected = new Destination(50);
            for (let i = 0; i < 50; ++i)
                expected[i] = source[i];
            destination.set(source);
            shouldBeArray(destination, expected, name + " overlapping set " + destinationOffset + " " + sourceOffset);
        }
    }
}

for (let Destination of constructors) {
    for (let Source of constructors)
        test(Destination, Source, values);
}
for (let Destination of bigIntConstructors) {
    for (let Source of bigIntConstructors)
        test(Destination, Source, bigIntValues);
}
