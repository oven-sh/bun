// @bun
function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error("bad value: " + actual + " expected: " + expected);
}

var int32Values = [0, -1, 3, 2147483647, -2147483648];

function scaleInPlace(v, s) {
    v.x = v.x * s;
    v.y = v.y * s + 0.5;
    return v.x + v.y;
}
noInline(scaleInPlace);

var doubleValues = [0.25, -0.0, 1.5e300, -3.75, NaN, Infinity, -Infinity, 5e-324];
for (var i = 0; i < testLoopCount; ++i) {
    var x = doubleValues[i % doubleValues.length];
    var v = { x: x, y: 1.25 };
    var result = scaleInPlace(v, 2);
    shouldBe(v.x, x * 2);
    shouldBe(v.y, 3);
    shouldBe(result, x * 2 + 3);
}

for (var i = 0; i < int32Values.length; ++i) {
    var x = int32Values[i];
    var v = { x: x, y: 4 };
    shouldBe(scaleInPlace(v, 0.5), x * 0.5 + 2.5);
    shouldBe(v.x, x * 0.5);
    shouldBe(v.y, 2.5);
}

var w = { x: "1", y: 2 };
shouldBe(scaleInPlace(w, 3), 9.5);

var globalValue = 0.5;
function makeCounter(initial) {
    var value = initial;
    return {
        read(scale) {
            value = value * scale;
            return value;
        },
        set(v) {
            value = v;
        },
    };
}

function readAll(object, counter) {
    return object.x * 2 + globalValue + counter.read(1);
}
noInline(readAll);

var counter = makeCounter(0.25);
for (var i = 0; i < testLoopCount; ++i) {
    var x = (i & 7) ? i + 0.5 : int32Values[(i >> 3) % int32Values.length];
    globalValue = (i & 3) ? 0.5 : int32Values[(i >> 2) % int32Values.length];
    var c = (i & 7) ? 0.25 : int32Values[(i >> 3) % int32Values.length];
    counter.set(c);
    shouldBe(readAll({ x: x }, counter), x * 2 + globalValue + c);
}

globalValue = -0;
counter.set(-0);
shouldBe(readAll({ x: -0 }, counter), -0);

for (var i = 0; i < int32Values.length; ++i) {
    var x = int32Values[i];
    globalValue = x;
    counter.set(x);
    shouldBe(readAll({ x: x }, counter), x * 4);
}

globalValue = 0.5;
counter.set(0.25);
shouldBe(readAll({ x: NaN }, counter), NaN);
globalValue = NaN;
shouldBe(readAll({ x: 1.5 }, counter), NaN);
globalValue = 0.5;
counter.set(NaN);
shouldBe(readAll({ x: 1.5 }, counter), NaN);

globalValue = 2;
counter.set(0.25);
shouldBe(readAll({ x: "4" }, counter), 10.25);
globalValue = "1";
shouldBe(readAll({ x: 1.5 }, counter), "310.25");
globalValue = 0.5;
shouldBe(readAll({ x: undefined }, counter), NaN);
counter.set("2");
shouldBe(readAll({ x: 1.5 }, counter), 5.5);
counter.set(undefined);
shouldBe(readAll({ x: 1.5 }, counter), NaN);
