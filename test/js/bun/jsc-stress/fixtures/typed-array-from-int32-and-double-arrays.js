// @bun
function shouldBe(actual, expected, message) {
    if (!Object.is(actual, expected))
        throw new Error(message + ": expected " + expected + " but got " + actual);
}

let constructors = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array];
let int32Values = [0, 1, -1, 127, 128, 255, 256, -129, 32768, 65536, 16777217, 2147483647, -2147483648];
let doubleValues = [-0, 0.5, 1.5, 2.5, -0.5, 254.5, 255.5, 65535.5, 2147483648, -2147483649, 4294967296.5, 1e20, 1e300, NaN, Infinity, -Infinity];

function makeArray(values, length, hasHoles) {
    let array = [];
    for (let i = 0; i < length; ++i)
        array[i] = values[i % values.length];
    if (hasHoles) {
        for (let i = 0; i < length; i += 3)
            delete array[i];
    }
    return array;
}

for (let Constructor of constructors) {
    for (let values of [int32Values, doubleValues]) {
        for (let length of [0, 1, 2, 7, 16, 33, 100]) {
            for (let hasHoles of [false, true]) {
                let source = makeArray(values, length, hasHoles);
                let expected = new Constructor(length);
                for (let i = 0; i < length; ++i)
                    expected[i] = source[i];

                let constructed = new Constructor(source);
                let from = Constructor.from(source);
                let set = new Constructor(length + 4);
                set.fill(42);
                set.set(source, 3);

                let message = Constructor.name + " " + length + " " + hasHoles;
                shouldBe(constructed.length, length, message);
                shouldBe(from.length, length, message);
                for (let i = 0; i < length; ++i) {
                    shouldBe(constructed[i], expected[i], message + " constructor at " + i);
                    shouldBe(from[i], expected[i], message + " from at " + i);
                    shouldBe(set[i + 3], expected[i], message + " set at " + i);
                }
                shouldBe(set[2], 42, message);
                shouldBe(set[length + 3], 42, message);
            }
        }
    }
}
