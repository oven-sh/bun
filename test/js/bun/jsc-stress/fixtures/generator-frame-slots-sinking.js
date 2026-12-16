// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

function* fewLocals(x) {
    let a = x + 1;
    yield a;
    return a * 2;
}

function* manyLocals(x) {
    let a = x + 1, b = x + 2, c = x + 3, d = x + 4, e = x + 5, f = x + 6, g = x + 7, h = x + 8;
    yield a;
    return a + b + c + d + e + f + g + h;
}

// The same next() call site resumes bodies with different frame slot counts, while each generator
// allocation stays local to this function and can be sunk.
function drivePolymorphic(x, useMany) {
    let iterator = useMany ? manyLocals(x) : fewLocals(x);
    let first = iterator.next().value;
    let second = iterator.next().value;
    return first + second;
}
noInline(drivePolymorphic);

function* savesObjects(x) {
    let a = { value: x };
    let b = [x, x + 1];
    let c = x + 2;
    yield c;
    return a.value + b[1] + c;
}

let escaped;
// The generator allocation is sunk, and its saved frame slots hold live values when an OSR exit or
// the escape below forces it to be materialized.
function driveMaterialization(x, shouldEscape) {
    let iterator = savesObjects(x);
    let first = iterator.next().value;
    if (shouldEscape)
        escaped = iterator;
    let second = iterator.next().value;
    return first + second;
}
noInline(driveMaterialization);

for (let i = 0; i < testLoopCount; ++i) {
    let x = i % 100;
    shouldBe(drivePolymorphic(x, i & 1), (i & 1) ? (x + 1) + (8 * x + 36) : (x + 1) + (x + 1) * 2);
    shouldBe(driveMaterialization(x, false), (x + 2) + (x + x + 1 + x + 2));
}

shouldBe(drivePolymorphic(0.5, true), 1.5 + (4 + 36));
shouldBe(drivePolymorphic(0.5, false), 1.5 + 3);
shouldBe(driveMaterialization(0.5, false), 2.5 + (0.5 + 1.5 + 2.5));
shouldBe(driveMaterialization(7, true), 9 + (7 + 8 + 9));
shouldBe(escaped.next().done, true);
