// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected: ${expected}`);
}

function* generator() { }

function create(empty, values) {
    return [
        // The elision is followed only by spreads which produce nothing.
        [, ...empty],
        [,, ...empty],
        [1,, ...empty],
        [...empty,, ...empty],
        [...values,, ...empty],
        [, ...empty, ...empty],
        [, ...empty,, ...empty],
        [, ...""],
        [, ...new Set],
        [, ...generator()],

        // Something is written after the elision.
        [, ...values],
        [, ...empty, 3],
        [, 3, ...empty],

        // The literal ends with an elision.
        [...empty,,],
        [, ...empty,,],
        [, ...values,,],
    ];
}
noInline(create);

// "_" is a hole.
const expected = ["_", "__", "1_", "_", "12_", "_", "__", "_", "_", "_", "_12", "_3", "_3", "_", "__", "_12_"];

for (let i = 0; i < testLoopCount; ++i) {
    let arrays = create([], [1, 2]);
    for (let j = 0; j < expected.length; ++j)
        shouldBe(arrays[j].length, expected[j].length);
}

let arrays = create([], [1, 2]);
shouldBe(arrays.length, expected.length);
for (let i = 0; i < expected.length; ++i) {
    let actual = "";
    for (let j = 0; j < arrays[i].length; ++j)
        actual += j in arrays[i] ? arrays[i][j] : "_";
    shouldBe(actual, expected[i]);
}
