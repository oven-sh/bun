// @bun
//@ defaultRun
//@ runNoJIT

const operations = [
    (a, b) => a & b,
    (a, b) => a | b,
    (a, b) => a ^ b,
    (a, b) => a << b,
    (a, b) => a >> b,
    (a, b) => a >>> b,
];

// This is a double array, so even its integral elements are loaded as doubles.
const magnitudes = [
    0, 1, 31, 32, 2 ** 31 - 1,
    Number.MIN_VALUE, 0.5, 1.5, 33.5,
    2 ** 31 - 0.5, 2 ** 31, 2 ** 31 + 1,
    2 ** 32 - 1, 2 ** 32, 2 ** 32 + 5,
    2 ** 53 - 1,
    2 ** 63 - 1024, 2 ** 63, 2 ** 63 + 2048,
    2 ** 64 + 4096, Number.MAX_VALUE, Infinity,
];

const values = [0, 1, -1, 31, 32, 0x7fffffff, -0x80000000, NaN, undefined, null, true, "3.5"];
for (const magnitude of magnitudes)
    values.push(magnitude, -magnitude);

for (const operation of operations) {
    noInline(operation);
    for (const a of values) {
        for (const b of values) {
            const actual = operation(a, b);
            const expected = operation(Object(a), b);
            if (!Object.is(actual, expected))
                throw new Error(`${operation} with ${a} and ${b}: expected ${expected} but got ${actual}`);
        }
    }
}
