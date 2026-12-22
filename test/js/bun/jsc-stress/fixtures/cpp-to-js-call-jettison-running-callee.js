// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: expected ${expected} but got ${actual}`);
}

const holder = { value: 1 };
let shouldJettison = false;

function jettisonCallerIfNeeded() {
    if (!shouldJettison)
        return;
    holder.value = 2;
    fullGC();
}
noInline(jettisonCallerIfNeeded);
noDFG(jettisonCallerIfNeeded);

// Optimized code folds holder.value, so replacing it jettisons this function while it is running.
function valueOf() {
    jettisonCallerIfNeeded();
    return holder.value;
}
noInline(valueOf);

const object = { valueOf };
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(Number(object), 1);

shouldJettison = true;
shouldBe(Number(object), 2);

shouldJettison = false;
fullGC();
shouldBe(Number(object), 2);
