// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected " + expected);
}

function tag(strings) { return strings; }

var source = `
    var outer = tag\`a\${1}b\`;
    function inner() { return tag\`c\${2}d\`; }
    var inners = [inner(), inner()];
    var arrow = () => tag\`e\`;
    var arrows = [arrow(), arrow()];
    var loop = [];
    for (var i = 0; i < 2; ++i)
        loop.push(tag\`f\`);
    result = { outer, inners, arrows, loop, inner };
`;

function evaluate(code) {
    var result;
    eval(code);
    return result;
}

var previous = [];
for (var i = 0; i < 1000; ++i) {
    var result = evaluate(source);
    shouldBe(result.outer[0], "a");
    shouldBe(result.outer.raw[1], "b");
    shouldBe(Object.isFrozen(result.outer), true);
    shouldBe(result.inners[0], result.inners[1]);
    shouldBe(result.inners[0][1], "d");
    shouldBe(result.inner(), result.inners[0]);
    shouldBe(result.arrows[0], result.arrows[1]);
    shouldBe(result.loop[0], result.loop[1]);
    for (var p of previous) {
        if (p.outer === result.outer || p.inners[0] === result.inners[0] || p.arrows[0] === result.arrows[0] || p.loop[0] === result.loop[0])
            throw new Error("template object shared across evaluations at iteration " + i);
    }
    if (previous.length < 4)
        previous.push(result);
    else
        previous[i % 4] = result;
}

function evaluateStrict(code) {
    "use strict";
    return eval(code);
}

var strictSource = "var x = tag`s`; x";
var first = evaluateStrict(strictSource);
var second = evaluateStrict(strictSource);
shouldBe(first[0], "s");
shouldBe(second[0], "s");
shouldBe(first !== second, true);

var sloppyLeak = "var leaked = tag`g`; leaked";
function evaluateSloppy(code) { return eval(code); }
var a = evaluateSloppy(sloppyLeak);
var b = evaluateSloppy(sloppyLeak);
shouldBe(a !== b, true);
shouldBe(a[0], b[0]);

var nestedOnly = "(function nested() { return tag`n${0}m`; })";
function evaluateNested(code) { return eval(code); }
var nestedFirst = evaluateNested(nestedOnly);
var nestedSecond = evaluateNested(nestedOnly);
shouldBe(nestedFirst(), nestedFirst());
shouldBe(nestedSecond(), nestedSecond());
shouldBe(nestedFirst() !== nestedSecond(), true);
shouldBe(nestedFirst()[0], "n");
shouldBe(nestedSecond().raw[1], "m");

var depth = 0;
var reentrantSource = "var before = tag`r${0}s`; var nestedResult = depth++ ? null : evaluateReentrant(reentrantSource); var after = tag`r${0}s`; [before, after, nestedResult]";
function evaluateReentrant(code) { return eval(code); }
var outerResult = evaluateReentrant(reentrantSource);
var innerResult = outerResult[2];
shouldBe(innerResult[2], null);
shouldBe(outerResult[0] !== innerResult[0], true);
shouldBe(outerResult[1] !== innerResult[1], true);
for (var r of [outerResult, innerResult]) {
    shouldBe(r[0] !== r[1], true);
    for (var strings of [r[0], r[1]]) {
        shouldBe(Array.isArray(strings), true);
        shouldBe(Object.isFrozen(strings), true);
        shouldBe(Object.isFrozen(strings.raw), true);
        shouldBe(strings.length, 2);
        shouldBe(strings[0], "r");
        shouldBe(strings[1], "s");
    }
}
