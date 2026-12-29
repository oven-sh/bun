// @bun
function shouldBe(actual, expected, message) {
    if (!Object.is(actual, expected))
        throw new Error(message + ": expected " + expected + " but got " + actual);
}

var input = new Float64Array(3);

function absIdiom() {
    var x = input[0];
    if (x < 0)
        x = -x;
    return x * 2;
}
noInline(absIdiom);

var floats = new Float32Array(2);
function absIdiomFloat() {
    var x = floats[0];
    if (x < 0)
        x = -x;
    floats[1] = x;
    return floats[1];
}
noInline(absIdiomFloat);

function negateOnElse() {
    var x = input[0];
    if (x >= 0) {
    } else
        x = -x;
    return x * 2;
}
noInline(negateOnElse);

function maxIdiom() {
    var a = input[0];
    var b = input[1];
    if (a < b)
        a = b;
    return a * 2;
}
noInline(maxIdiom);

function twoVariables() {
    var a = input[0];
    var b = input[1];
    var x, y;
    if (a < input[2]) {
        x = a;
        y = b;
    } else {
        x = b;
        y = a;
    }
    return x * 3 + y;
}
noInline(twoVariables);

function swapIdiom() {
    var a = input[0];
    var b = input[1];
    if (b < a) {
        var t = a;
        a = b;
        b = t;
    }
    return a * 10 + b;
}
noInline(swapIdiom);

function negateBoth() {
    var a = input[0];
    var b = input[1];
    var x;
    if (input[2] > 0.5)
        x = -a;
    else
        x = -b;
    return x * 2;
}
noInline(negateBoth);

function wrapIdiom() {
    var t = input[0];
    if (t < -1)
        t += 2;
    if (t >= 1)
        t -= input[1];
    return t * 2;
}
noInline(wrapIdiom);

var intInput = new Int32Array(1);
function intCondition() {
    var a = input[0];
    var b = input[1];
    var x;
    if ((intInput[0] & 1) !== 0)
        x = a + b;
    else
        x = a - b;
    return x * 2;
}
noInline(intCondition);

function call(fn, a, b, c) {
    input[0] = a;
    input[1] = b;
    input[2] = c;
    return fn();
}

function callInt(flag, a, b) {
    intInput[0] = flag;
    input[0] = a;
    input[1] = b;
    return intCondition();
}

function callFloat(x) {
    floats[0] = x;
    return absIdiomFloat();
}

for (var i = 0; i < testLoopCount; ++i) {
    shouldBe(call(absIdiom, -2.5), 5, "absIdiom(-2.5)");
    shouldBe(call(absIdiom, 2.5), 5, "absIdiom(2.5)");
    shouldBe(call(absIdiom, -0), -0, "absIdiom(-0)");
    shouldBe(call(absIdiom, 0), 0, "absIdiom(0)");
    shouldBe(call(absIdiom, NaN), NaN, "absIdiom(NaN)");
    shouldBe(call(absIdiom, -Infinity), Infinity, "absIdiom(-Infinity)");
    shouldBe(call(absIdiom, Infinity), Infinity, "absIdiom(Infinity)");
    shouldBe(call(absIdiom, -1e-310), 2e-310, "absIdiom(-1e-310)");

    shouldBe(callFloat(-1.5), 1.5, "absIdiomFloat(-1.5)");
    shouldBe(callFloat(2.5), 2.5, "absIdiomFloat(2.5)");
    shouldBe(callFloat(-0), -0, "absIdiomFloat(-0)");
    shouldBe(callFloat(NaN), NaN, "absIdiomFloat(NaN)");
    shouldBe(callFloat(-Infinity), Infinity, "absIdiomFloat(-Infinity)");

    shouldBe(call(negateOnElse, -2.5), 5, "negateOnElse(-2.5)");
    shouldBe(call(negateOnElse, 2.5), 5, "negateOnElse(2.5)");
    shouldBe(call(negateOnElse, -0), -0, "negateOnElse(-0)");
    shouldBe(call(negateOnElse, NaN), NaN, "negateOnElse(NaN)");

    shouldBe(call(maxIdiom, 1.5, 2.5), 5, "maxIdiom(1.5, 2.5)");
    shouldBe(call(maxIdiom, 2.5, 1.5), 5, "maxIdiom(2.5, 1.5)");
    shouldBe(call(maxIdiom, NaN, 1.5), NaN, "maxIdiom(NaN, 1.5)");
    shouldBe(call(maxIdiom, 1.5, NaN), 3, "maxIdiom(1.5, NaN)");
    shouldBe(call(maxIdiom, -0, 0), -0, "maxIdiom(-0, 0)");
    shouldBe(call(maxIdiom, 0, -0), 0, "maxIdiom(0, -0)");

    shouldBe(call(twoVariables, 1.5, 2.5, 2), 7, "twoVariables(1.5, 2.5, 2)");
    shouldBe(call(twoVariables, 1.5, 2.5, 1), 9, "twoVariables(1.5, 2.5, 1)");
    shouldBe(call(twoVariables, 1.5, 2.5, NaN), 9, "twoVariables(1.5, 2.5, NaN)");
    shouldBe(call(twoVariables, NaN, 2.5, 1), NaN, "twoVariables(NaN, 2.5, 1)");

    shouldBe(call(swapIdiom, 1.5, 2.5), 17.5, "swapIdiom(1.5, 2.5)");
    shouldBe(call(swapIdiom, 2.5, 1.5), 17.5, "swapIdiom(2.5, 1.5)");
    shouldBe(call(swapIdiom, -0, -0), -0, "swapIdiom(-0, -0)");
    shouldBe(call(swapIdiom, -0, 0), 0, "swapIdiom(-0, 0)");
    shouldBe(call(swapIdiom, 0, -0), 0, "swapIdiom(0, -0)");
    shouldBe(call(swapIdiom, NaN, 1.5), NaN, "swapIdiom(NaN, 1.5)");
    shouldBe(call(swapIdiom, 1.5, NaN), NaN, "swapIdiom(1.5, NaN)");

    shouldBe(call(negateBoth, 1.5, 2.5, 0.75), -3, "negateBoth(1.5, 2.5, 0.75)");
    shouldBe(call(negateBoth, 1.5, 2.5, 0.25), -5, "negateBoth(1.5, 2.5, 0.25)");
    shouldBe(call(negateBoth, 1.5, 2.5, NaN), -5, "negateBoth(1.5, 2.5, NaN)");

    shouldBe(call(wrapIdiom, -1.5, 2), 1, "wrapIdiom(-1.5, 2)");
    shouldBe(call(wrapIdiom, 1.5, 2), -1, "wrapIdiom(1.5, 2)");
    shouldBe(call(wrapIdiom, 0.25, 2), 0.5, "wrapIdiom(0.25, 2)");
    shouldBe(call(wrapIdiom, -0, 2), -0, "wrapIdiom(-0, 2)");
    shouldBe(call(wrapIdiom, 1, 1), 0, "wrapIdiom(1, 1)");
    shouldBe(call(wrapIdiom, 0.5, NaN), 1, "wrapIdiom(0.5, NaN)");
    shouldBe(call(wrapIdiom, 0.5, Infinity), 1, "wrapIdiom(0.5, Infinity)");
    shouldBe(call(wrapIdiom, -1.5, NaN), 1, "wrapIdiom(-1.5, NaN)");
    shouldBe(call(wrapIdiom, -1.5, Infinity), 1, "wrapIdiom(-1.5, Infinity)");
    shouldBe(call(wrapIdiom, NaN, 2), NaN, "wrapIdiom(NaN, 2)");
    shouldBe(call(wrapIdiom, -Infinity, 2), -Infinity, "wrapIdiom(-Infinity, 2)");
    shouldBe(call(wrapIdiom, Infinity, Infinity), NaN, "wrapIdiom(Infinity, Infinity)");

    shouldBe(callInt(1, 3.5, 1.5), 10, "intCondition(1, 3.5, 1.5)");
    shouldBe(callInt(0, 3.5, 1.5), 4, "intCondition(0, 3.5, 1.5)");
    shouldBe(callInt(-1, 3.5, 1.5), 10, "intCondition(-1, 3.5, 1.5)");
    shouldBe(callInt(0, -0, 0), -0, "intCondition(0, -0, 0)");
    shouldBe(callInt(1, -0, 0), 0, "intCondition(1, -0, 0)");
    shouldBe(callInt(1, Infinity, Infinity), Infinity, "intCondition(1, Infinity, Infinity)");
    shouldBe(callInt(0, Infinity, Infinity), NaN, "intCondition(0, Infinity, Infinity)");
    shouldBe(callInt(1, 1.5, NaN), NaN, "intCondition(1, 1.5, NaN)");
}
