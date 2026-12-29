// @bun
//@ if $jitTests then runDefault("--useConcurrentJIT=false") else skip end
//@ runDefault("--useConcurrentJIT=false")
// The second directive is not upstream's. It gives the option of the first one in a form that jsc-stress.test.ts reads:
// with the concurrent JIT the optimized code of dispatch() may not be installed yet when its compiles are counted, and
// the count is 0.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

// numberOfDFGCompiles() reports this when the DFG is disabled.
const manyCompiles = 1000000;

const kinds = 40;
const statementsPerKind = 30;

function makeCase(kind) {
    let body = "";
    for (let i = 0; i < statementsPerKind; ++i)
        body += `acc = (acc + o.p${(kind + i) % 8} * ${i + kind + 1}) % 1000003;\n`;
    return body;
}

let object = { };
for (let i = 0; i < 8; ++i)
    object["p" + i] = i + 1;

function reference(kind, seed) {
    let acc = seed;
    for (let i = 0; i < statementsPerKind; ++i)
        acc = (acc + object["p" + ((kind + i) % 8)] * (i + kind + 1)) % 1000003;
    return acc;
}

// A large dispatch that sees only one kind of input for a while. Its profiles stop growing for a
// couple of checks, but optimizing it then would compile code for one kind and recompile it once
// the other kinds arrive.
let dispatchSource = "var acc = seed;\nswitch (kind) {\n";
for (let kind = 0; kind < kinds; ++kind)
    dispatchSource += `case ${kind}:\n${makeCase(kind)}break;\n`;
dispatchSource += "}\nreturn acc;";
let dispatch = new Function("o", "kind", "seed", dispatchSource);

for (let i = 0; i < 2000; ++i)
    shouldBe(dispatch(object, 0, i), reference(0, i));
for (let i = 0; i < 20000; ++i)
    shouldBe(dispatch(object, i % kinds, i), reference(i % kinds, i));

let dispatchCompiles = numberOfDFGCompiles(dispatch);
if (dispatchCompiles !== 1 && dispatchCompiles !== manyCompiles)
    throw new Error("expected one compile of the dispatch, got " + dispatchCompiles);

// A large function whose code after its hot loop cannot run before the loop exits.
let loopSource = "var acc = 0;\nfor (var i = 0; i < n; ++i) {\n" + makeCase(0) + "}\n";
for (let kind = 1; kind < kinds; ++kind)
    loopSource += `if (n === ${kind}) {\n${makeCase(kind)}}\n`;
loopSource += "return acc;";
let loop = new Function("o", "n", loopSource);

let expected = 0;
for (let i = 0; i < 32000; ++i)
    expected = reference(0, expected);
shouldBe(loop(object, 32000), expected);
