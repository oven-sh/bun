// @bun
//@ runDefault("--useDFGJIT=0")
// The directive is not upstream's. The Baseline JIT's code for &, |, ^ and << now converts an operand that is a double
// itself, where it called the C++ slow path (WebKit/WebKit@ea3c632772), and upstream keeps the functions below in the
// Baseline JIT with noDFG(). Bun has no noDFG(): preload.js gives noFTL() under that name, so the DFG compiles the
// functions that are called most, and only their first calls run the Baseline JIT's code. With the DFG off, a function
// that has left the LLInt stays in the Baseline JIT.

function shouldBe(actual, expected, name, a, b) {
    if (actual !== expected)
        throw new Error(name + "(" + String(a) + ", " + String(b) + "): expected " + expected + " but got " + actual);
}

function bitOr(a, b) { return a | b; }
function bitAnd(a, b) { return a & b; }
function bitXor(a, b) { return a ^ b; }
function lShift(a, b) { return a << b; }
function rShift(a, b) { return a >> b; }
function urShift(a, b) { return a >>> b; }
function orZero(a) { return a | 0; }
function andConst(a) { return a & 0xff00; }
function xorConst(a) { return a ^ -1; }
function shiftConst(a) { return a << 25; }
function constOr(b) { return 3 | b; }
function constAnd(b) { return 0xff00 & b; }
function constXor(b) { return -1 ^ b; }
function constShift(b) { return 3 << b; }

for (const f of [bitOr, bitAnd, bitXor, lShift, rShift, urShift, orZero, andConst, xorConst, shiftConst, constOr, constAnd, constXor, constShift]) {
    noInline(f);
    noDFG(f);
}

const values = [
    0, 1, -1, 7, 0x7fffffff, -0x80000000, 1.5, -1.5, 0.5, -0.0, 2147483648, 4294967295, 4294967296,
    1097364144128, -1097364144128, 1e20, -1e20, 2 ** 53, 2 ** 63, 2 ** 64 + 4096, 1.7976931348623157e308,
    5e-324, Infinity, -Infinity, NaN, 123456789.987, -987654321.123
];
const others = [undefined, null, true, false, "12", "abc", { valueOf() { return 6; } }, [3]];

function slowToInt32(x) {
    return Number(BigInt.asIntN(32, BigInt(Math.trunc(Number.isFinite(x) ? x : 0))));
}
const int32s = values.map(slowToInt32);

for (let i = 0; i < 4; ++i) {
    for (let x = 0; x < values.length; ++x) {
        const a = values[x];
        const ia = int32s[x];
        for (let y = 0; y < values.length; ++y) {
            const b = values[y];
            const ib = int32s[y];
            shouldBe(bitOr(a, b), ia | ib, "bitOr", a, b);
            shouldBe(bitAnd(a, b), ia & ib, "bitAnd", a, b);
            shouldBe(bitXor(a, b), ia ^ ib, "bitXor", a, b);
            shouldBe(lShift(a, b), ia << (ib & 31), "lShift", a, b);
            shouldBe(rShift(a, b), ia >> (ib & 31), "rShift", a, b);
            shouldBe(urShift(a, b), ia >>> (ib & 31), "urShift", a, b);

            shouldBe(bitOr(ia, b), ia | ib, "bitOr", ia, b);
            shouldBe(bitOr(a, ib), ia | ib, "bitOr", a, ib);
            shouldBe(bitAnd(ia, b), ia & ib, "bitAnd", ia, b);
            shouldBe(bitAnd(a, ib), ia & ib, "bitAnd", a, ib);
            shouldBe(bitXor(ia, b), ia ^ ib, "bitXor", ia, b);
            shouldBe(bitXor(a, ib), ia ^ ib, "bitXor", a, ib);
            shouldBe(lShift(ia, b), ia << (ib & 31), "lShift", ia, b);
            shouldBe(lShift(a, ib), ia << (ib & 31), "lShift", a, ib);
        }
        shouldBe(orZero(a), ia, "orZero", a);
        shouldBe(andConst(a), ia & 0xff00, "andConst", a);
        shouldBe(xorConst(a), ia ^ -1, "xorConst", a);
        shouldBe(shiftConst(a), ia << 25, "shiftConst", a);
        shouldBe(constOr(a), 3 | ia, "constOr", a);
        shouldBe(constAnd(a), 0xff00 & ia, "constAnd", a);
        shouldBe(constXor(a), -1 ^ ia, "constXor", a);
        shouldBe(constShift(a), 3 << (ia & 31), "constShift", a);
    }

    shouldBe(bitOr(undefined, 1.5), 1, "bitOr", undefined, 1.5);
    shouldBe(bitOr(2.5, "12"), 14, "bitOr", 2.5, "12");
    shouldBe(bitAnd(7.9, true), 1, "bitAnd", 7.9, true);
    shouldBe(bitXor(null, -2.5), -2, "bitXor", null, -2.5);
    shouldBe(lShift(1.5, { valueOf() { return 4; } }), 16, "lShift", 1.5, "object");
    shouldBe(lShift([3], 2.9), 12, "lShift", "[3]", 2.9);
    shouldBe(orZero("abc"), 0, "orZero", "abc");
    shouldBe(constOr("12"), 15, "constOr", "12");
    shouldBe(bitOr(10n, 5n), 15n, "bitOr", "10n", "5n");
    let threw = false;
    try {
        bitOr(10n, 1.5);
    } catch (e) {
        threw = e instanceof TypeError;
    }
    shouldBe(threw, true, "bitOr throws", "10n", 1.5);
    for (const o of others) {
        shouldBe(bitOr(o, 2.5), slowToInt32(Number(o)) | 2, "bitOr", o, 2.5);
        shouldBe(lShift(2.5, o), 2 << (slowToInt32(Number(o)) & 31), "lShift", 2.5, o);
    }
}
