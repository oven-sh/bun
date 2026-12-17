// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function expectedString(value, radix) {
    const bigRadix = BigInt(radix);
    const sign = value < 0n ? "-" : "";
    let rest = value < 0n ? -value : value;
    let result = "";
    do {
        result = "0123456789abcdefghijklmnopqrstuvwxyz"[Number(rest % bigRadix)] + result;
        rest /= bigRadix;
    } while (rest);
    return sign + result;
}

function check(value) {
    const expected = expectedString(value, 10);
    shouldBe(value.toString(), expected);
    shouldBe(value.toString(10), expected);
    shouldBe(String(value), expected);
    shouldBe(`${value}`, expected);
    shouldBe({ [value]: 1 }[expected], 1);
    for (const radix of [3, 9, 11, 36])
        shouldBe(value.toString(radix), expectedString(value, radix));
}

function checkAround(value) {
    for (let delta = -1n; delta <= 1n; ++delta) {
        check(value + delta);
        check(-(value + delta));
    }
}

// Cover both sides of the boundaries between one and two digits, on 32-bit and 64-bit platforms.
for (const bits of [1n, 31n, 32n, 33n, 53n, 63n, 64n, 65n])
    checkAround(1n << bits);
for (let exponent = 0n; exponent <= 21n; ++exponent)
    checkAround(10n ** exponent);

shouldBe((0xffffffffffffffffn).toString(), "18446744073709551615");
shouldBe((-0xffffffffffffffffn).toString(), "-18446744073709551615");
shouldBe((0x10000000000000000n).toString(), "18446744073709551616");
