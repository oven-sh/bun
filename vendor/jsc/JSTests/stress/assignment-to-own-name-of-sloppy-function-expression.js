function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function identity(value) { return value; }

const tests = [
    [(function f() { var y = (f = 5); return y; }), 5],
    [(function f() { let y = (f = 5); return y; }), 5],
    [(function f() { var y; y = f = 5; return y; }), 5],
    [(function f() { var x, y; x = y = f = 5; return x + y; }), 10],
    [(function f() { return (f = 5); }), 5],
    [(function f() { return identity(f = 5); }), 5],
    [(function f() { return identity(f = identity(5)) + (f = 1); }), 6],
    [(function f() { var [y = (f = 5)] = []; return y; }), 5],
    [(function f() { var { y = (f = 5) } = {}; return y; }), 5],
    [(function f(y = (f = 5)) { return y; }), 5],
    [(function f() { var y = [f = 5, f = 6]; return y[0] * 10 + y[1]; }), 56],
    [(function f() { var y = { a: f = 5 }; return y.a; }), 5],
    [(function f() { var y = `${f = 5}`; return y; }), "5"],
    [(function f() { var y = true ? (f = 5) : 1; return y; }), 5],
    [(function f() { var y = (f = 5) || 1; return y; }), 5],
    [(function f() { var y = 1 && (f = 5); return y; }), 5],
    [(function f() { var y = (1, f = 5); return y; }), 5],
    [(function f() { var y = 1; y += (f = 5); return y; }), 6],
    [(function f() { var y = 1; y = (f = y); return y; }), 1],
    [(function f() { var y = -(f = 5); return y; }), -5],
    [(function f() { var o = {}; o.a = f = 5; return o.a; }), 5],
    [(function f() { switch (f = 5) { case 5: return 1; } return 0; }), 1],
    [(function f() { if (f = 0) return 1; return 2; }), 2],
    [(function f() { for (var y = (f = 5); y < 7; y++); return y; }), 7],
    [(function f() { var y; for (y of [f = 5]); return y; }), 5],
    [(function f() { try { throw (f = 5); } catch (error) { return error; } }), 5],
    [(function f() { var y = ++f; return y; }), NaN],
    [(function f() { var y = f++; return y; }), NaN],
    [(function f() { return ++f; }), NaN],
    [(function f() { return identity(f--); }), NaN],
    [(function f() { var y = (f -= 1); return y; }), NaN],
    [(function f() { var y = (f |= 5); return y; }), 5],
    [(function f() { return (f |= 5); }), 5],
    [(function f() { return identity(f |= 5); }), 5],
    [(function f() { var [y = (f |= 5)] = []; return y; }), 5],
    [(function f() { var y = (f >>>= 1); return y; }), 0],
    [(function f() { var y = (f += "x"); return y.endsWith("x"); }), true],
    [(function f() { return (f += "x").endsWith("x"); }), true],
    [(function f() { var y = (f ||= 5); return y === f; }), true],
    [(function f() { var y = (f &&= 5); return y; }), 5],
    [(function f() { return identity(f &&= 5); }), 5],
    [(function f() { var y = (f ??= 5); return y === f; }), true],
    [(function f() { var y = (f = 5); return typeof f + y; }), "function5"],
    [(function f() { var y = (f = 5); return (() => f)() === f && y; }), 5],
    [(function f() { return (() => { var y = (f = 5); return y; })(); }), 5],
    [(function f() { return (() => { var y = (f |= 5); return y; })(); }), 5],
    [(function f() { return (() => { var y = f++; return y; })(); }), NaN],
    [(function f() { eval(""); var y = (f = 5); return y; }), 5],
    [(function f() { eval(""); var y = (f |= 5); return y; }), 5],
    [(function f() { "use strict"; var y = 9; try { y = (f = 5); } catch (error) { return y; } return 0; }), 9],
    [(function f() { "use strict"; var y = 9; try { y = (f |= 5); } catch (error) { return y; } return 0; }), 9],
    [(function* f() { var y = (f = 5); yield y; }), 5],
];

for (let i = 0; i < testLoopCount; ++i) {
    for (const [test, expected] of tests) {
        let actual = test();
        if (typeof actual === "object")
            actual = actual.next().value;
        shouldBe(actual, expected);
    }
}
