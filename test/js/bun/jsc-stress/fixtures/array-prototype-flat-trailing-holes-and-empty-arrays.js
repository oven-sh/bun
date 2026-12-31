// @bun
function shouldBeArray(actual, expected, message) {
    if (actual.length !== expected.length)
        throw new Error(`${message}: bad length: ${actual.length}, expected: ${expected.length}`);
    for (let i = 0; i < expected.length; ++i) {
        // No value is undefined, so this catches holes too.
        if (actual[i] !== expected[i])
            throw new Error(`${message}: bad value at ${i}: ${String(actual[i])}, expected: ${String(expected[i])}`);
    }
}

// An empty array whose storage is not ArrayWithUndecided.
function makeEmpty(value) {
    let array = [value];
    array.pop();
    return array;
}

const kinds = {
    int32: i => i,
    double: i => i + 0.5,
    contiguous: i => "s" + i,
};

// Small results, where some lengths fill the storage exactly, and ones whose storage is a large allocation.
const lengths = [2000];
for (let i = 0; i <= 17; ++i)
    lengths.push(i);

const empties = [makeEmpty(1), makeEmpty(1.5), makeEmpty("x"), []];

for (const [name, makeValue] of Object.entries(kinds)) {
    for (const length of lengths) {
        const expected = [];
        for (let i = 0; i < length; ++i)
            expected.push(makeValue(i));
        const message = `${name} ${length}`;

        // Holes at the end of the receiver.
        const array = expected.slice();
        array.push(makeValue(0), makeValue(0));
        delete array[length];
        delete array[length + 1];
        shouldBeArray(array.flat(), expected, `${message} trailing holes`);

        // Holes at the end of a nested array, and after it.
        const outer = [array, empties[2], "x"];
        delete outer[2];
        shouldBeArray(outer.flat(), expected, `${message} nested trailing holes`);

        if (length > 100)
            continue;

        // Elements which still need to be written after the holes.
        shouldBeArray([array, empties[2], "last"].flat(), [...expected, "last"], `${message} element after holes`);
        shouldBeArray([array, empties[2], ["last"]].flat(), [...expected, "last"], `${message} array after holes`);

        // Empty arrays at the end.
        for (const empty of empties) {
            shouldBeArray([expected, empty, empty].flat(), expected, `${message} trailing empty arrays`);
            shouldBeArray([[expected], [[empty], empty]].flat(Infinity), expected, `${message} deep trailing empty array`);
        }

        // The depth limit is reached at an empty array, so it is an element.
        shouldBeArray([expected, [empties[2]]].flat(), [...expected, empties[2]], `${message} depth limit`);
    }
}

// A hole which is backed by the prototype must be an element.
{
    const items = [];
    for (let i = 0; i < 9; ++i)
        items.push("s" + i);
    const array = items.slice();
    array.push("x");
    delete array[9];
    shouldBeArray(array.flat(), items, "before the prototype has an index");
    Array.prototype[9] = "proto";
    try {
        shouldBeArray(array.flat(), [...items, "proto"], "after the prototype has an index");
        shouldBeArray([array].flat(), [...items, "proto"], "nested, after the prototype has an index");
    } finally {
        delete Array.prototype[9];
    }
}
