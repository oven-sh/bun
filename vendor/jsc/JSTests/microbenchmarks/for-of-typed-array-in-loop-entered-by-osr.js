// The loop that calls sum() runs once, so it enters optimized code at its header, with sum() and the iterator's
// next() inlined into it.
const values = new Uint32Array(128);
for (let i = 0; i < values.length; ++i)
    values[i] = i;

function sum() {
    let result = 0;
    for (const value of values)
        result += value;
    return result;
}

let total = 0;
for (let i = 0; i < 4e4; ++i)
    total += sum();

if (total !== 8128 * 4e4)
    throw new Error(`bad value: ${total}`);
