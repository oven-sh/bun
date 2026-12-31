// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ', expected: ' + expected);
}

function load(string, index) { return string[index]; }
noInline(load);

function has(string, index) { return index in Object(string); }
noInline(has);

function makeRope(left, right) { return left + right; }
noInline(makeRope);

const latin1 = 'abcdefghij';
const twoByte = '\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053';

for (let i = 0; i < testLoopCount; ++i) {
    const index = i % 10;
    const rope = makeRope(latin1.slice(0, 5), twoByte.slice(5));
    const strings = [latin1, twoByte, rope];
    for (const string of strings) {
        shouldBe(load(string, index), string.charAt(index));
        shouldBe(has(string, index), true);
    }
    shouldBe(load(latin1, 10 + index), undefined);
    shouldBe(has(twoByte, 10 + index), false);
}
