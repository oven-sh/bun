// @bun
//@ runDefault("--useDFGJIT=0", "--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=10", "--thresholdForJITSoon=10")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected ${String(expected)}`);
}

const count = 58;
let names = Array.from({ length: count }, (_, i) => `v${i}`);
let declarations = names.map((name, i) => `let ${name} = base + ${i};`).join("\n");

for (let i = 0; i < count; ++i) {
    let generator = new Function(`
        return function* sparse(base) {
            ${declarations}
            yield [${names.join()}].length;
            return [v0, v${i}].join();
        }`)();
    // Suspend in LLInt and resume after tier-up, so that a mistake cannot cancel out between the save and the restore.
    let suspended = generator(100);
    shouldBe(suspended.next().value, count);
    for (let base = 0; base < 10; ++base) {
        let iterator = generator(base);
        shouldBe(iterator.next().value, count);
        shouldBe(iterator.next().value, `${base},${base + i}`);
    }
    shouldBe(suspended.next().value, `100,${100 + i}`);
}
