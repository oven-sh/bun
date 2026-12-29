// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

class Point {
    constructor(x) {
        this.x = x;
    }
}

function compute(points) {
    var result = 0;
    for (var i = 0; i < points.length; ++i)
        result += points[i].scaled;
    return result;
}
noInline(compute);

var points = [];
for (var i = 0; i < 100; ++i)
    points.push(new Point(i));

for (var factor = 1; factor <= 6; ++factor) {
    var currentFactor = factor;
    Object.defineProperty(Point.prototype, "scaled", {
        get() { return this.x * currentFactor; },
        configurable: true,
    });
    var expected = factor * (99 * 100 / 2);
    for (var i = 0; i < testLoopCount; ++i)
        shouldBe(compute(points), expected);
}
