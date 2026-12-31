// @bun
function shouldBeArray(actual, expected) {
    if (actual.length !== expected.length)
        throw new Error(`bad length: ${actual.length}, expected: ${expected.length}`);
    for (let i = 0; i < expected.length; ++i) {
        if (actual[i] !== expected[i])
            throw new Error(`bad value at ${i}: ${actual[i]}, expected: ${expected[i]}`);
    }
}

for (const undecided of [[], new Array(3)]) {
    shouldBeArray([undecided].flat(), []);
    shouldBeArray([undecided, [1], undecided, [1.5], ["a"], 2, undecided].flat(), [1, 1.5, "a", 2]);
    shouldBeArray([[[undecided, 1], undecided], 2].flat(Infinity), [1, 2]);
    shouldBeArray([undecided].flat(0), [undecided]);
    shouldBeArray([undecided, [undecided]].flat(), [undecided]);
}

// A hole which is backed by the prototype must be an element.
shouldBeArray([1, Object.setPrototypeOf(new Array(3), { 1: "custom" }), 2].flat(), [1, "custom", 2]);

const other = createGlobalObject();
other.Array.prototype[1] = "other";
shouldBeArray([1, new other.Array(3), 2].flat(), [1, "other", 2]);

Array.prototype[1] = "proto";
shouldBeArray([1, [], new Array(3), 2].flat(), [1, "proto", 2]);
