// @bun
function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error("bad value: " + actual + " expected: " + expected);
}

var globalDouble = 0.5;
var bits = new Uint32Array(2);
var doubles = new Float64Array(bits.buffer);

function storeEverywhere(object, scale, index) {
    var closureDouble = 0.25;
    function updateClosure() {
        closureDouble = closureDouble * scale + 0.125;
        return closureDouble;
    }
    object.x = object.x * scale + 0.5;
    globalDouble = globalDouble * scale + 0.75;
    var closureResult = updateClosure();
    object.y = doubles[index];
    return object.x + closureResult;
}
noInline(storeEverywhere);

bits[0] = 0x00000001;
bits[1] = 0xfffc0000;
for (var i = 0; i < testLoopCount; ++i) {
    globalDouble = 0.5;
    var object = { x: 1.5, y: 0.5 };
    var result = storeEverywhere(object, 2, 0);
    shouldBe(object.x, 3.5);
    shouldBe(globalDouble, 1.75);
    shouldBe(result, 3.5 + 0.625);
    shouldBe(object.y, NaN);
}

globalDouble = 3;
var object = { x: 2, y: 0 };
shouldBe(storeEverywhere(object, 0.5, 0), 1.5 + 0.25);
shouldBe(globalDouble, 2.25);
shouldBe(object.y, NaN);
