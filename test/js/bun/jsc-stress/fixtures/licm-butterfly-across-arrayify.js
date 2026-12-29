// @bun
function assert(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function makeObject() {
    const object = { };
    for (let i = 0; i < 20; ++i)
        object["p" + i] = i;
    return object;
}

function test(object, rows, n) {
    let result = 0;
    for (let i = 0; i < n; ++i) {
        result += rows[i % rows.length][0];
        result += object.p19;
    }
    return result;
}
noInline(test);

const object = makeObject();
const rows = [[1.5], [2.5], [3], [4]];
for (let i = 0; i < testLoopCount; ++i)
    assert(test(object, rows, 8), 1.5 + 2.5 + 3 + 4 + 1.5 + 2.5 + 3 + 4 + 19 * 8);

const aliased = makeObject();
const aliasedRows = [[1.5], aliased];
let result = test(aliased, aliasedRows, 4);
assert(result !== result, true);
assert(aliased.p19, 19);
assert(test(object, [[0.5], [1]], 2), 0.5 + 1 + 19 * 2);
