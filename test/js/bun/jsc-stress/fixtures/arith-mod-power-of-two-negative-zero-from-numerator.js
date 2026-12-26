// @bun
function shouldBe(actual, expected, message) {
    if (!Object.is(actual, expected))
        throw new Error(message + ": expected " + String(Object.is(expected, -0) ? "-0" : expected) + " but got " + String(Object.is(actual, -0) ? "-0" : actual));
}

function fill(view, numBytes, counter) {
    for (let i = 0; i < numBytes; ++i)
        view[i] = (i + counter) % 256;
}
noInline(fill);

function mod256(a, b) {
    return (a + b) % 256;
}
noInline(mod256);

function mod2(n) {
    n |= 0;
    return n % 2;
}
noInline(mod2);

function mod1024(n) {
    n |= 0;
    return n % 1024;
}
noInline(mod1024);

function fillReadModifyWrite(view, numBytes, counter) {
    for (let i = 0; i < numBytes; ++i)
        view[i] = (view[i] + counter) % 256;
}
noInline(fillReadModifyWrite);

function referenceMod(n, divisor) {
    let r = n - Math.trunc(n / divisor) * divisor;
    if (r === 0 && n < 0)
        return -0;
    return r;
}

let view = new Uint8Array(600);
let rmwView = new Uint8Array(600);
for (let iteration = 0; iteration < testLoopCount; ++iteration) {
    if (iteration < 300) {
        let counter = (iteration % 7) * 37 + 1;
        fill(view, 600, counter);
        for (let i = 0; i < 600; i += 97)
            shouldBe(view[i], (i + counter) % 256, "fill " + i);

        rmwView[0] = iteration & 0xff;
        fillReadModifyWrite(rmwView, 600, counter);
        shouldBe(rmwView[0], ((iteration & 0xff) + counter) % 256, "fillReadModifyWrite " + iteration);
    }

    shouldBe(mod256(iteration, 3), (iteration + 3) % 256, "mod256 positive");
    shouldBe(mod2(iteration), iteration % 2, "mod2 positive");
    shouldBe(mod1024(iteration * 13), (iteration * 13) % 1024, "mod1024 positive");
}

fill(view, 600, -512);
for (let i = 0; i < 600; ++i)
    shouldBe(view[i], ((i - 512) % 256 + 256) % 256, "fill with negative numerators " + i);

for (let i = 0; i < 600; ++i)
    rmwView[i] = i & 0xff;
fillReadModifyWrite(rmwView, 600, -255);
for (let i = 0; i < 600; ++i)
    shouldBe(rmwView[i], (((i & 0xff) - 255) % 256 + 256) % 256, "fillReadModifyWrite with negative non-zero remainders " + i);

for (let i = 0; i < 600; ++i)
    rmwView[i] = i & 0xff;
fillReadModifyWrite(rmwView, 600, -256);
for (let i = 0; i < 600; ++i)
    shouldBe(rmwView[i], (((i & 0xff) - 256) % 256 + 256) % 256, "fillReadModifyWrite with negative zero remainders " + i);

let cases = [-1, -2, -255, -256, -257, -511, -512, -513, -1024, -1025, -2147483648, -2147483647, -2147483392, 0, 1, 255, 256, 257, 2147483647];
for (let n of cases) {
    shouldBe(mod256(n, 0), referenceMod(n, 256), "mod256(" + n + ")");
    shouldBe(mod2(n), referenceMod(n, 2), "mod2(" + n + ")");
    shouldBe(mod1024(n), referenceMod(n, 1024), "mod1024(" + n + ")");
}
