// @bun
function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error(`expected ${expected} but got ${actual}`);
}

const operations = {
    sub: ["x - y", (x, y) => x - y],
    mul: ["x * y", (x, y) => x * y],
    div: ["x / y", (x, y) => x / y],
    mod: ["x % y", (x, y) => x % y],
    pow: ["x ** y", (x, y) => x ** y],
};

const oddValues = [undefined, null, true, false, NaN, -0, 0.5, 2 ** 31, "3", { valueOf() { return 4; } }];

for (let name in operations) {
    let [source, reference] = operations[name];
    noDFG(reference);

    // null and undefined reach the default value check, but not the arithmetic.
    let defaultValue = new Function("x", "y = 4", `return ${source};`);
    // null and undefined do reach the arithmetic, more and more often.
    let passThrough = new Function("x", "y", `return ${source};`);
    noInline(defaultValue);
    noInline(passThrough);

    for (let i = 0; i < testLoopCount; ++i) {
        shouldBe(defaultValue(i), reference(i, 4));
        shouldBe(defaultValue(i, 3), reference(i, 3));

        let y = i % 3 ? 5 : i % 2 ? undefined : null;
        shouldBe(passThrough(i, y), reference(i, y));
        shouldBe(passThrough(y, i & 7), reference(y, i & 7));
    }

    for (let x of oddValues) {
        for (let y of oddValues) {
            shouldBe(passThrough(x, y), reference(x, y));
            shouldBe(defaultValue(x, y), reference(x, y === undefined ? 4 : y));
        }
    }

    for (let func of [defaultValue, passThrough]) {
        if (numberOfDFGCompiles(func) > 10 && numberOfDFGCompiles(func) < 1000)
            throw new Error(`${name}: compiled ${numberOfDFGCompiles(func)} times`);
    }
}
