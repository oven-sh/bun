// @bun
// A compound assignment must store to the property before its result is assigned to a local,
// because that local can be the base of the property, and because the store can throw.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${String(expected)} but got ${String(actual)}`);
}

function dot() {
    let o = { k: 1 }, keep = o;
    o = o.k += 1;
    shouldBe(o, 2, "dot result");
    shouldBe(keep.k, 2, "dot property");
}

function dotStrict() {
    "use strict";
    let o = { k: 1 }, keep = o;
    o = o.k += 1;
    shouldBe(o, 2, "strict dot result");
    shouldBe(keep.k, 2, "strict dot property");
}

function dotVar() {
    var o = { k: 7 }, keep = o;
    o = o.k >>>= 1;
    shouldBe(o, 3, "var dot result");
    shouldBe(keep.k, 3, "var dot property");
}

function dotParameter(o) {
    let keep = o;
    o = o.k *= 3;
    shouldBe(o, 6, "parameter dot result");
    shouldBe(keep.k, 6, "parameter dot property");
}

function dotStrcat(s) {
    let o = { k: "a" }, keep = o;
    o = o.k += s + "b" + s;
    shouldBe(o, "acbc", "strcat result");
    shouldBe(keep.k, "acbc", "strcat property");
}

function dotRightUsesBase() {
    let o = { k: 1, j: 10 }, keep = o;
    o = o.k += o.j;
    shouldBe(o, 11, "right uses base result");
    shouldBe(keep.k, 11, "right uses base property");
}

function dotChain() {
    let o = { k: 1 }, keep = o, p;
    p = o = o.k += 1;
    shouldBe(p, 2, "chain p");
    shouldBe(o, 2, "chain o");
    shouldBe(keep.k, 2, "chain property");
}

function dotNested() {
    let a = { k: 1 }, b = { k: 10 }, keepA = a, keepB = b;
    a = a.k += b = b.k += 1;
    shouldBe(a, 12, "nested a");
    shouldBe(b, 11, "nested b");
    shouldBe(keepA.k, 12, "nested a.k");
    shouldBe(keepB.k, 11, "nested b.k");
}

function bracket(p) {
    let o = { k: 1 }, keep = o;
    o = o[p] += 1;
    shouldBe(o, 2, "bracket result");
    shouldBe(keep.k, 2, "bracket property");
}

function bracketStrict(p) {
    "use strict";
    let o = { k: 1 }, keep = o;
    o = o[p] += 1;
    shouldBe(o, 2, "strict bracket result");
    shouldBe(keep.k, 2, "strict bracket property");
}

function bracketConstant() {
    let o = [1], keep = o;
    o = o[0] -= 1;
    shouldBe(o, 0, "constant bracket result");
    shouldBe(keep[0], 0, "constant bracket property");

    o = { k: 1 }, keep = o;
    o = o["k"] += 1;
    shouldBe(o, 2, "string bracket result");
    shouldBe(keep.k, 2, "string bracket property");
}

function bracketSubscript(p) {
    let o = { k: 1 };
    p = o[p] += 1;
    shouldBe(p, 2, "subscript result");
    shouldBe(o.k, 2, "subscript property");

    let i = 0, a = [5];
    i = a[i] += 1;
    shouldBe(i, 6, "index result");
    shouldBe(a[0], 6, "index property");
    shouldBe(a.length, 1, "index length");
}

function forIn() {
    let o = { k: 1 }, keep = o;
    for (let p in o)
        o = o[p] += 1;
    shouldBe(o, 2, "for-in result");
    shouldBe(keep.k, 2, "for-in property");
}

class Private {
    #x = 1;
    get #y() { return this.#x; }
    set #y(value) { this.#x = value; }

    static field() {
        let o = new Private, keep = o;
        o = o.#x += 1;
        shouldBe(o, 2, "private field result");
        shouldBe(keep.#x, 2, "private field");
    }

    static accessor() {
        let o = new Private, keep = o;
        o = o.#y += 1;
        shouldBe(o, 2, "private accessor result");
        shouldBe(keep.#x, 2, "private accessor");
    }
}

class Base {
    get k() { return 1; }
    set k(value) { this.stored = value; }
}
class Derived extends Base {
    dot() {
        let x = 0;
        x = super.k += 1;
        shouldBe(x, 2, "super dot result");
        shouldBe(this.stored, 2, "super dot property");
    }
    bracket(p) {
        let x = 0;
        this.stored = 0;
        x = super[p] += 1;
        shouldBe(x, 2, "super bracket result");
        shouldBe(this.stored, 2, "super bracket property");
    }
}

const throwing = {
    get k() { return 1; },
    set k(value) { throw new Error("setter"); },
};

// The local keeps its value when the store throws.
function storeThrows(p) {
    let x = "before", caught = 0;
    try { x = throwing.k += 1; } catch { ++caught; }
    shouldBe(x, "before", "dot store throws");
    try { x = throwing[p] += 1; } catch { ++caught; }
    shouldBe(x, "before", "bracket store throws");
    shouldBe(caught, 2, "caught");
}

// The result is the computed value, not what a setter stored.
function setterIgnoresValue() {
    let o = { get k() { return 1; }, set k(value) { this.stored = value; } }, keep = o;
    o = o.k += 1;
    shouldBe(o, 2, "setter result");
    shouldBe(keep.stored, 2, "setter stored");
}

// The result of the assignment is ignored.
function ignored(p) {
    let o = { k: 1 };
    o.k += 1;
    o[p] += 1;
    shouldBe(o.k, 3, "ignored");
    return void (o.k += 1);
}

let derived = new Derived;
for (let i = 0; i < testLoopCount; ++i) {
    dot();
    dotStrict();
    dotVar();
    dotParameter({ k: 2 });
    dotStrcat("c");
    dotRightUsesBase();
    dotChain();
    dotNested();
    bracket("k");
    bracketStrict("k");
    bracketConstant();
    bracketSubscript("k");
    forIn();
    Private.field();
    Private.accessor();
    derived.dot();
    derived.bracket("k");
    storeThrows("k");
    setterIgnoresValue();
    ignored("k");
}

shouldBe(eval("let o = { k: 1 }, keep = o; o = o.k += 1; keep.k"), 2, "eval dot property");
shouldBe(eval("let q = { k: 1 }, keep = q; q = q['k'] += 1; keep.k"), 2, "eval bracket property");
// The result can be the completion value.
shouldBe(eval("let r = { k: 1 }; r.k += 1"), 2, "eval completion value");
