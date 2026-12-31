// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

const yields = 400;
const locals = 10;
let source = "(function* (base) {\n";
for (let i = 0; i < locals; ++i)
    source += `    let v${i} = base + ${i};\n`;
for (let i = 0; i < yields; ++i) {
    source += `    yield ${i};\n`;
    for (let j = 0; j < locals; ++j)
        source += (i + 1) >> j & 1 ? `    v${j} = base + ${i};\n` : `    v${j} += 1;\n`;
}
source += "    return [" + Array.from({ length: locals }, (_, i) => "v" + i).join(", ") + "];\n})";
let generator = (0, eval)(source);

for (let base = 0; base < 5; ++base) {
    let expected = Array.from({ length: locals }, (_, i) => base + i);
    let iterator = generator(base);
    for (let i = 0; i < yields; ++i) {
        shouldBe(iterator.next().value, i);
        for (let j = 0; j < locals; ++j)
            expected[j] = (i + 1) >> j & 1 ? base + i : expected[j] + 1;
    }
    shouldBe(iterator.next().value.join(), expected.join());
}
