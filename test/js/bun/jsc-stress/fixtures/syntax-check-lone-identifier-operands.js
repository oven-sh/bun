// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function shouldThrowSyntaxError(source) {
    let error = null;
    try {
        (0, eval)(source);
    } catch (e) {
        error = e;
    }
    if (!(error instanceof SyntaxError))
        throw new Error("expected SyntaxError for: " + source + " got: " + error);
}

(0, eval)(`
var outerResult = (function () {
    let a = 1, b = 2, c = 3;
    function pick(x, y, z) { return x * 100 + y * 10 + z; }
    function inner() {
        let list = [a, b, c];
        let swapped;
        [a, b] = [b, a];
        swapped = pick(a, b, c);
        let arrow = (a, b) => a - b;
        let template = \`\${a}-\${b}\`;
        c;
        return [list.join(), swapped, arrow(c, a), template, (b), typeof undefinedName];
    }
    return inner();
})();
`);
shouldBe(outerResult.join("|"), "1,2,3|213|1|2-1|1|undefined");

(0, eval)(`
var closureResult = (function () {
    function make() {
        let captured = 40;
        return function () { return [captured, captured][1] + 2; };
    }
    return make()();
})();
`);
shouldBe(closureResult, 42);

(0, eval)(`
var asyncResult = (function () {
    var async = 7;
    function f(x) { return x; }
    function g() { return f(async); }
    return g();
})();
`);
shouldBe(asyncResult, 7);

(0, eval)(`
var argumentsResult = (function () {
    function id(x) { return x; }
    function f() { return [arguments][0].length; }
    function g() { return (() => [arguments][0].length)(); }
    function h() { return (() => (arguments)[0])(); }
    function k() { return (() => id(arguments))()[1]; }
    return [f(1, 2, 3), g(1, 2, 3), h(10, 20), k(10, 20)];
})();
`);
shouldBe(argumentsResult.join(), "3,3,10,20");

(0, eval)(`
var evalResult = (function () {
    function f() { var e = eval; return [e][0] === eval; }
    function g() {
        let secret = 42;
        function inner() { return (eval)("secret"); }
        return inner();
    }
    let obj = {
        x: 9,
        m() { return (() => (eval)("this.x"))(); }
    };
    return [f(), g(), obj.m()];
})();
`);
shouldBe(evalResult.join(), "true,42,9");

(0, eval)(`
var generatorResult = (function () {
    function* g() { let values = [yield, yield]; return values.join(); }
    let it = g();
    it.next();
    it.next(1);
    return it.next(2).value;
})();
`);
shouldBe(generatorResult, "1,2");

(0, eval)(`
var literalResult = (function () {
    function id(x) { return x; }
    function pack(a, b, c, d, e, f, g, h) { return [a, b, c, d, e, f, g, h === globalThis]; }
    function f() { return [1, 2.5, "s", null, true, false, typeof this, (0x10), 'q']; }
    function callArgs() { return pack(1, 2.5, "s", null, true, false, 1n, this); }
    function parens() { return [(1), (2.5), ("s"), (null), (true), (false), (1n), (this) === globalThis]; }
    let obj1 = { v: 7, m() { return (() => (this))().v; } };
    let obj2 = { v: 8, m() { return (() => id(this))().v; } };
    class B {}
    class D extends B {
        constructor() {
            super();
            return (() => (this))();
        }
    }
    let arrow = () => [this === globalThis, 3];
    return [
        f().concat(arrow()).join(),
        callArgs().join(),
        parens().join(),
        obj1.m(),
        obj2.m(),
        new D() instanceof D
    ];
})();
`);
shouldBe(literalResult.join("|"), "1,2.5,s,,true,false,object,16,q,true,3|1,2.5,s,,true,false,1,true|1,2.5,s,,true,false,1,true|7|8|true");

(0, eval)(`
var arrowBodyResult = (function () {
    function id(x) { return x; }
    let x = 11, y = 22;
    function testArrows(cond) {
        let a1 = () => x;
        let a2 = id(() => x);
        let a3, a5;
        { a5 = () => x}
        let a4 = cond?()=>x:()=>y;
        let obj = {
            v: 5,
            m() {
                let list = [() => 1, () => "s", () => 1n, () => this];
                return [list[0](), list[1](), list[2](), list[3]().v];
            }
        };
        a3 = () => y;
        return [a1(), a2(), a3(), a4(), a5(), obj.m().join()];
    }
    return testArrows(true).concat(testArrows(false)[3]);
})();
`);
shouldBe(arrowBodyResult.join("|"), "11|11|22|11|11|1,s,1,5|22");

(0, eval)(`
var colonAndBigIntResult = (function () {
    function testColon(cond, val) {
        const FOO = 3;
        let a = 10, b = 20;
        let t1 = cond?a:b;
        let t2 = cond?1:2;
        let t3 = cond?1n:2n;
        let t4 = cond?"s":"t";
        let s;
        switch (val) {
        case 0: s = "zero"; break;
        case "s": s = "str"; break;
        case 1n: s = "bi"; break;
        case FOO: s = "foo"; break;
        default: s = "other"; break;
        }
        return [t1, t2, t3, t4, s];
    }
    let obj = {
        tag: "self",
        m(cond) { return (cond?this:null).tag; }
    };
    return [
        testColon(true, 0).join(),
        testColon(false, "s").join(),
        testColon(true, 1n).join(),
        testColon(false, 3).join(),
        obj.m(true)
    ];
})();
`);
shouldBe(colonAndBigIntResult.join("|"), "10,1,1,s,zero|20,2,2,t,str|10,1,1,s,bi|20,2,2,t,foo|self");

shouldThrowSyntaxError(`function f() { class C { x = [arguments]; } }`);
shouldThrowSyntaxError(`function f() { class C { static { g(arguments); } } }`);
shouldThrowSyntaxError(`function f() { class C { x = [\\u0061rguments]; } }`);
shouldThrowSyntaxError(`function f() { class C { static { g(\\u0061rguments); } } }`);
shouldThrowSyntaxError(`function f() { class C { x = () => (arguments); } }`);
shouldThrowSyntaxError(`function f() { "use strict"; (arguments) = 1; }`);
shouldThrowSyntaxError(`function f() { "use strict"; (arguments)++; }`);
shouldThrowSyntaxError(`function f() { "use strict"; ++(arguments); }`);
shouldThrowSyntaxError(`function f() { "use strict"; delete (arguments); }`);
shouldThrowSyntaxError(`function f() { "use strict"; [(arguments)] = [1]; }`);
shouldThrowSyntaxError(`function f() { "use strict"; for ((arguments) in x) {} }`);
shouldThrowSyntaxError(`function f() { "use strict"; (eval) = 1; }`);
shouldThrowSyntaxError(`function f() { "use strict"; (eval)++; }`);
shouldThrowSyntaxError(`function f() { "use strict"; ++(eval); }`);
shouldThrowSyntaxError(`function f() { "use strict"; delete (eval); }`);
shouldThrowSyntaxError(`function f() { "use strict"; [(eval)] = [1]; }`);
shouldThrowSyntaxError(`function f() { "use strict"; for ((eval) in x) {} }`);
shouldThrowSyntaxError(`function f() { async function g() { h(await); } }`);
shouldThrowSyntaxError(`function f() { "use strict"; g(let); }`);
shouldThrowSyntaxError(`function f() { "use strict"; g(static); }`);
shouldThrowSyntaxError(`function f() { "use strict"; g(010); }`);
shouldThrowSyntaxError(`function f() { "use strict"; g("\\07"); }`);
shouldThrowSyntaxError(`function f() { g(enum); }`);
shouldThrowSyntaxError(`function f() { g(a b); }`);
shouldThrowSyntaxError(`function f() { g(a,,b); }`);
shouldThrowSyntaxError(`function f() { (a, b) = 1; }`);
