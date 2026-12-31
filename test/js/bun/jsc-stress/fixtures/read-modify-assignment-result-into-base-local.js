// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function one() { return 1; }
var getter = { get v() { return 2; } };

function dotPure(x) { var o = x; x = x.p += 1; return o.p * 100 + x; }
function dotCall(x) { var o = x; x = x.p += one(); return o.p * 100 + x; }
function dotGetter(x) { var o = x; x = x.p -= getter.v; return o.p * 100 + x; }
function dotString(x) { var o = x; x = x.s += "a" + one(); return o.s + x; }
function dotComma(x) { var o = x; x = (0, x.p *= one() + 1); return o.p * 100 + x; }
function dotConditional(x, c) { var o = x; x = c ? x.p += one() : 0; return o.p * 100 + x; }
function dotChained(x) { var o = x; var r = x = x.p <<= one(); return o.p * 1000 + x * 10 + r; }
function dotShortCircuit(x) { var o = x; x &&= x.p += one(); return o.p * 100 + x; }
function dotNested(x) { var o = x; x = x.q.p += one(); return o.q.p * 100 + x; }
function bracketPure(x) { var o = x; x = x[0] += 1; return o[0] * 100 + x; }
function bracketCall(x) { var o = x; x = x[0] += one(); return o[0] * 100 + x; }
function bracketKey(x, k) { var o = x; x = x[k] ^= one(); return o[k] * 100 + x; }
function bracketString(x) { var o = x; x = x["p"] **= one() + 1; return o.p * 100 + x; }
function keyLocal(o, k) { k = o[k] += one(); return o.p * 100 + (k === 3 ? 1 : 0); }
function resolveCall(x) { x += one(); x -= getter.v; x *= one() + 2; return x; }
function resolveThrows(x) {
    try {
        x += (function () { throw new Error("rhs"); })();
    } catch (e) { }
    return x;
}
function resolveLoop(a) {
    var sum = 0;
    for (var i = 0; i < a.length; ++i)
        sum += a[i].length;
    return sum;
}
function argumentsAlias(a) {
    function write(args) { args[0] = 100; return 1; }
    a += write(arguments);
    return a;
}

var sym = Symbol();
var symbolPrimitive = { [Symbol.toPrimitive]() { return sym; } };
var stringPrimitive = { [Symbol.toPrimitive]() { return "ok"; } };

function emptyStringAddThrows(s) {
    var x1 = s, t1 = false;
    try { x1 += (one(), ""); } catch (e) { t1 = e instanceof TypeError; }
    var x2 = s, t2 = false;
    try { x2 += ""; } catch (e) { t2 = e instanceof TypeError; }
    var x3 = s, t3 = false;
    try { x3 &&= x3 + ""; } catch (e) { t3 = e instanceof TypeError; }
    var x4 = s, t4 = false;
    try { x4 &&= "" + x4; } catch (e) { t4 = e instanceof TypeError; }
    var x5 = 0, t5 = false;
    try { x5 ||= "" + s; } catch (e) { t5 = e instanceof TypeError; }
    var x6 = null, t6 = false;
    try { x6 ??= s + ""; } catch (e) { t6 = e instanceof TypeError; }
    var x7 = 42, t7 = false;
    try { x7 = s + ""; } catch (e) { t7 = e instanceof TypeError; }
    return t1 && x1 === s
        && t2 && x2 === s
        && t3 && x3 === s
        && t4 && x4 === s
        && t5 && x5 === 0
        && t6 && x6 === null
        && t7 && x7 === 42;
}
function emptyStringAddSuccess(s) {
    var a = s; a += (one(), "");
    var b = s; b &&= "" + b;
    return a + ":" + b;
}

function rhsMutateResolve() {
    var a = 2; a += (a = 10, 1);
    var b = 2; b += (b++, 1);
    var c = 2; c += ++c;
    var d = 5; d += (d--, 1);
    var e = 5; e += --e;
    var f = 2; f += ([f] = [10], 1);
    var g = 2; g += (g &&= 10, 1);
    return a === 3 && b === 3 && c === 5 && d === 6 && e === 9 && f === 3 && g === 3;
}
function rhsMutateDot(other) {
    var o1 = { p: 2 }, a = o1;
    o1.p = (o1 = other, 1);
    var o2 = { p: 2 }, b = o2;
    o2.p += (o2 = other, 1);
    var o3 = { p: 0 }, c = o3;
    o3.p ||= (o3 = other, 1);
    return a.p === 1 && b.p === 3 && c.p === 1 && other.p === 3 && o1 === other && o2 === other && o3 === other;
}
function rhsMutateBracket(other) {
    var o1 = { a: 2, b: 3 }, r1 = o1, k1 = "a";
    o1[k1] = (o1 = other, k1 = "b", 1);
    var o2 = { a: 2, b: 3 }, r2 = o2, k2 = "a";
    o2[k2] += (o2 = other, k2 = "b", 1);
    var o3 = { a: 0, b: 3 }, r3 = o3, k3 = "a";
    o3[k3] ||= (o3 = other, k3 = "b", 1);
    return r1.a === 1 && r1.b === 3
        && r2.a === 3 && r2.b === 3
        && r3.a === 1 && r3.b === 3
        && other.a === 4 && other.b === 5
        && o1 === other && o2 === other && o3 === other
        && k1 === "b" && k2 === "b" && k3 === "b";
}

for (var i = 0; i < testLoopCount; ++i) {
    shouldBe(dotPure({ p: 1 }), 202);
    shouldBe(dotCall({ p: 1 }), 202);
    shouldBe(dotGetter({ p: 5 }), 303);
    shouldBe(dotString({ s: "x" }), "xa1xa1");
    shouldBe(dotComma({ p: 3 }), 606);
    shouldBe(dotConditional({ p: 1 }, true), 202);
    shouldBe(dotChained({ p: 3 }), 6066);
    shouldBe(dotShortCircuit({ p: 1 }), 202);
    shouldBe(dotNested({ q: { p: 1 } }), 202);
    shouldBe(bracketPure([1]), 202);
    shouldBe(bracketCall([1]), 202);
    shouldBe(bracketKey({ k: 3 }, "k"), 202);
    shouldBe(bracketString({ p: 3 }), 909);
    shouldBe(keyLocal({ p: 2 }, "p"), 301);
    shouldBe(resolveCall(4), 9);
    shouldBe(resolveThrows(7), 7);
    shouldBe(resolveLoop(["a", "bc", "def"]), 6);
    shouldBe(argumentsAlias(1), 2);
    shouldBe(emptyStringAddThrows(symbolPrimitive), true);
    shouldBe(emptyStringAddSuccess(stringPrimitive), "ok:ok");
    shouldBe(rhsMutateResolve(), true);
    shouldBe(rhsMutateDot({ p: 3 }), true);
    shouldBe(rhsMutateBracket({ a: 4, b: 5 }), true);
}
