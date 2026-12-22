// @bun
function caller(f, x) {
    return f(x);
}
noInline(caller);

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

// The CodeBlock owning the inner FunctionExecutable and the scope's SymbolTable stays alive while the singleton
// closure and scope die in an eden collection.
function youngOwnerDeadSingleton(round) {
    let makeClosure = new Function("i", "let captured = i; function inner(x) { return x + captured; } return inner;");
    let makeCounter = new Function("i", "let count = i; return function () { return ++count; };");
    let f = makeClosure(round);
    let counter = makeCounter(round);
    for (let i = 0; i < testLoopCount; ++i) {
        shouldBe(caller(f, i), i + round);
        shouldBe(counter(), round + i + 1);
    }
    f = null;
    counter = null;
    edenGC();
    return [makeClosure, makeCounter];
}

// The owner is old and its only singleton is created afterwards, so the singleton is young when it dies in an eden collection.
function oldOwnerYoungSingleton(round) {
    let makeClosure = new Function("i", "flag", "if (!flag) return null; let captured = i; return function (x) { return x + captured; };");
    shouldBe(makeClosure(round, false), null);
    fullGC();
    let f = makeClosure(round, true);
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(caller(f, i), i + round);
    f = null;
    edenGC();
    return makeClosure;
}

// The structures cached by the callee's inline caches (and weakly referenced by its optimized CodeBlock) die
// while the callee's FunctionExecutable and its caller stay alive.
function deadCodeBlockEdgeAndCachedStructures(round) {
    let get = new Function("o", "return o.x + o.p;");
    let proto = { p: round };
    let makeObject = () => {
        let o = Object.create(proto);
        o["y" + round] = 0;
        o.x = 1;
        return o;
    };
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(caller(get, makeObject()), 1 + round);
    proto = null;
    makeObject = null;
    edenGC();
    shouldBe(caller(get, { x: 2, p: 3 }), 5);
    return get;
}

let keep = [];
for (let round = 0; round < 4; ++round) {
    keep.push(youngOwnerDeadSingleton(round));
    keep.push(oldOwnerYoungSingleton(round));
    keep.push(deadCodeBlockEdgeAndCachedStructures(round));
    edenGC();
}
fullGC();
