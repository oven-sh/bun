// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function closure(a, b, c, d) {
    return [a, b, c, d].sort((x, y) => x * 0.5 - y * 0.5);
}
noInline(closure);

function comparator(x, y) {
    return x * 0.5 - y * 0.5;
}

function constant(a, b, c, d) {
    return [a, b, c, d].sort(comparator);
}
noInline(constant);

for (let i = 0; i < testLoopCount; i++) {
    shouldBe(closure(16, 8, 12, 4).join(), "4,8,12,16");
    shouldBe(constant(16, 8, 12, 4).join(), "4,8,12,16");
}
