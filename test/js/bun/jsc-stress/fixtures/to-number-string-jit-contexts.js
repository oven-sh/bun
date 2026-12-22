// @bun
function shouldBe(actual, expected, message) {
    if (!Object.is(actual, expected))
        throw new Error(message + ': bad value: ' + String(actual) + ' expected: ' + String(expected));
}

// The operand is a constant, so it is known not to be a rope.
function constants() {
    return Number('12345') + Number('123456789') + Number('-7') + Number('1.5') + Number('1234567890');
}
noInline(constants);

// charCodeAt resolves the rope before the conversion.
function afterCharCodeAt(string) {
    return string.charCodeAt(0) + Number(string);
}
noInline(afterCharCodeAt);

// The result is used as an int32, as a double, and as an index.
function asIndex(array, string) { return array[+string]; }
noInline(asIndex);
function asDouble(string) { return +string + 0.5; }
noInline(asDouble);
function asInt32(string) { return (+string + 1) | 0; }
noInline(asInt32);

// The string is still needed after the conversion.
function keepsString(string) { return +string + string; }
noInline(keepsString);

// Values in many registers, both GPRs and FPRs, live across the conversion, on both the inline path and the call.
function manyLive(a, b, c, d, e, f, string) {
    let x = a + b, y = c * d, z = e - f;
    let number = +string;
    return number + x * 2 + y * 3 + z * 5 + a + b + c + d + e + f;
}
noInline(manyLive);

function unused(string) { +string; return 42; }
noInline(unused);

function inLoop(string) {
    let result = 0;
    for (let i = 0; i < 4; ++i)
        result += Number(string);
    return result;
}
noInline(inLoop);

var manyLiveCases = [['7', 7], ['999999999', 999999999], ['1000000000', 1000000000], ['-5', -5], ['2.5', 2.5]];
var array = [];
for (var i = 0; i < 100; ++i)
    array.push(i * 3);

for (var i = 0; i < testLoopCount; ++i) {
    var integer = i % 100;
    var string = String(integer);
    shouldBe(constants(), 12345 + 123456789 - 7 + 1.5 + 1234567890, 'constants');
    shouldBe(afterCharCodeAt('1' + string), 49 + Number('1' + string), 'afterCharCodeAt');
    shouldBe(asIndex(array, string), integer * 3, 'asIndex');
    shouldBe(asDouble(string), integer + 0.5, 'asDouble');
    shouldBe(asInt32(string), integer + 1, 'asInt32');
    shouldBe(keepsString(string), integer + string, 'keepsString');
    for (var [text, value] of manyLiveCases)
        shouldBe(manyLive(1.5, 2.5, 3, 4, 5, 6, text), value + 8 + 36 - 5 + 22, 'manyLive ' + text);
    shouldBe(unused(string), 42, 'unused');
    shouldBe(inLoop(string), integer * 4, 'inLoop');
}

// Non-strings after the functions were compiled for strings.
for (var [value, expected] of [[5, 5], [1.5, 1.5], [undefined, NaN], [null, 0], [true, 1], [{ valueOf() { return '42'; } }, 42], [new String('17'), 17]]) {
    shouldBe(asDouble(value), expected + 0.5, 'asDouble ' + String(value));
    shouldBe(inLoop(value), expected * 4, 'inLoop ' + String(value));
}
