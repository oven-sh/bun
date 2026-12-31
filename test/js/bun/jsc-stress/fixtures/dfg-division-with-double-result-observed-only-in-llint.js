// @bun
//@ skip if not $jitTests
//@ runDefault("--useConcurrentJIT=0")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function relax(x, a, c) {
    var invC = 1 / c;
    var last = x[0];
    for (var k = 0; k < 40; ++k) {
        for (var i = 1; i < x.length; ++i)
            last = x[i] = (x[i] + a * last) * invC;
    }
    return last;
}
noInline(relax);

function expected(length, a, c) {
    var x = new Array(length).fill(1.5);
    var last = x[0];
    for (var k = 0; k < 40; ++k) {
        for (var i = 1; i < x.length; ++i)
            last = x[i] = (x[i] + a * last) / c;
    }
    return last;
}

var iterations = Math.min(testLoopCount, 500);
for (var i = 0; i < iterations; ++i) {
    var length = 64 + (i % 7);
    var a = (i % 3) ? 1 : 0;
    var c = (i % 5 === 4) ? 1 : 4;
    var x = new Array(length).fill(1.5);
    shouldBe(relax(x, a, c), expected(length, a, c));
}
shouldBe(numberOfDFGCompiles(relax) <= 1, true);
shouldBe(relax([3, 2], 1, 0), Infinity);
