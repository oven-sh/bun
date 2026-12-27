// @bun
function makeArray() {
    let array = [];
    for (let i = 0; i < 64; ++i)
        array.push(3000000000 + i * 12345.5);
    array[9] = -0;
    array[17] = Infinity;
    array[25] = -Infinity;
    array[33] = 1e300;
    array[45] = -2147483648.5;
    array[49] = 9007199254740994;
    return array;
}

function test(d, out, stop) {
    let c;
    let x = 0;
    for (let i = 1; i < d.length; ++i) {
        c = d[i - 1];
        if (i % 4 === 0)
            c = (c >>> 8) ^ (c << 3);
        else if (i % 7 === 0)
            c = 4294967301;
        else if (i % 11 === 0)
            c = NaN;
        x ^= c;
        out[i] = d[i] ^ c;
        // This d.length never runs during warm-up, so it exits from optimized code with c live.
        if (i === stop)
            return d.length ? c : 0;
    }
    return x;
}
noInline(test);

function loadOrHalve(d, i, c) {
    if (i & 3)
        return d[i];
    return c >>> 1;
}

function testInlinedReturn(d) {
    let c = 0;
    let x = 0;
    for (let i = 0; i < d.length; ++i) {
        c = loadOrHalve(d, i, c);
        x ^= c;
    }
    return x;
}
noInline(testInlinedReturn);

const reference = eval(`(${test})`);
noDFG(reference);
const referenceInlinedReturn = eval(`(${testInlinedReturn})`);
noDFG(referenceInlinedReturn);

function run(f, stop) {
    let out = [];
    let result = f(makeArray(), out, stop);
    return { result, out };
}

function check(actual, expected, stop) {
    if (!Object.is(actual.result, expected.result))
        throw new Error("stop " + stop + ": bad result: " + actual.result + " expected: " + expected.result);
    if (actual.out.length !== expected.out.length)
        throw new Error("stop " + stop + ": bad out length: " + actual.out.length + " expected: " + expected.out.length);
    for (let i = 0; i < actual.out.length; ++i) {
        if (!Object.is(actual.out[i], expected.out[i]))
            throw new Error("stop " + stop + ": bad out[" + i + "]: " + actual.out[i] + " expected: " + expected.out[i]);
    }
}

const expected = run(reference, -1);
const array = makeArray();
const expectedInlinedReturn = referenceInlinedReturn(array);
for (let i = 0; i < testLoopCount; ++i) {
    check(run(test, -1), expected, -1);
    let result = testInlinedReturn(array);
    if (result !== expectedInlinedReturn)
        throw new Error("bad inlined return result: " + result + " expected: " + expectedInlinedReturn);
}

for (let stop of [3, 10, 7, 11, 4, 18, 26, 34, 46, 50])
    check(run(test, stop), run(reference, stop), stop);
