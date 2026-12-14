// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

// The optimized code checks the structure of `step` once on entry. Once objects of a
// second structure show up, most calls exit right away and run in the lower tier.
function solve(step, items) {
    let sum = 0;
    for (let i = 0; i < items.length; ++i) {
        let item = items[i];
        sum += item.a * step.dt + item.b * step.ratio;
        if (step.warm)
            sum += item.c;
    }
    return sum;
}
noInline(solve);

let items = [];
for (let i = 0; i < 256; ++i)
    items.push({ a: i, b: i * 2, c: 1 });

let stepA = { dt: 2, ratio: 3, warm: true };
let stepB = { ratio: 3, dt: 2, warm: true };
let expected = solve({ dt: 2, ratio: 3, warm: true }, items);

for (let i = 0; i < testLoopCount; ++i)
    shouldBe(solve(stepA, items), expected);
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(solve((i % 8) ? stepB : stepA, items), expected);
