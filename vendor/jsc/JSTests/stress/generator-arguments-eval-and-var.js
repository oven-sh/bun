function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`Expected ${errorType.name}, got ${String(error)}`);
}

function* evalLength() { yield eval("arguments.length"); }
function* evalTypeof() { yield eval("typeof arguments"); }
function* evalInArrow() { yield (() => eval("arguments[1]"))(); }
function* evalStrict() { "use strict"; yield eval("arguments.length"); }
function* evalWrite(a) { eval("arguments[0] = 9"); yield a; }
function* evalVar() { eval("var arguments = 7"); yield arguments; }
function* varWithoutValue() { var arguments; yield arguments.length; }
function* varNeverReached(a) { if (0) { var arguments = 3; } yield arguments.length; }
function* varWithValue() { var arguments = 5; yield arguments; }
function* varBesideDefault(a = 1) { var arguments; yield arguments.length; }
function* varInLoop() { for (var arguments of [1, 2]); yield arguments; }
function* declared() { yield typeof arguments; function arguments() { } }
function* parameter(arguments) { var arguments; yield arguments; }
function* lexical() { let arguments = 4; yield arguments; }
function* letAndEval() { let arguments = 4; yield eval("arguments"); }
function* inBlock() { { function arguments() { } } yield typeof arguments; }
function* inBlockBesideVar() { var arguments = 1; yield arguments; { function arguments() { } } yield typeof arguments; }
function* inBlockBesideVarAndDefault(a = 1) { var arguments; { function arguments() { } } yield typeof arguments; }

function first(generator) { return generator.next().value; }

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(first(evalLength(1, 2)), 2);
    shouldBe(first(evalTypeof(1)), "object");
    shouldBe(first(evalInArrow(1, 2)), 2);
    shouldBe(first(evalStrict(1, 2, 3)), 3);
    shouldBe(first(evalWrite(1)), 9);
    shouldBe(first(evalVar(1)), 7);
    shouldBe(first(varWithoutValue(1, 2)), 2);
    shouldBe(first(varNeverReached(1, 2, 3)), 3);
    shouldBe(first(varWithValue(1)), 5);
    shouldBe(first(varBesideDefault(1, 2)), 2);
    shouldBe(first(varInLoop(1)), 2);
    shouldBe(first(declared(1)), "function");
    shouldBe(first(parameter(6)), 6);
    shouldBe(first(lexical(1)), 4);
    shouldBe(first(letAndEval(1)), 4);
    shouldBe(first(inBlock(1)), "function");
    shouldBe([...inBlockBesideVar(1)].join(), "1,function");
    shouldBe(first(inBlockBesideVarAndDefault(1)), "function");
}

async function asyncEval() { await 0; return eval("arguments.length"); }
async function asyncVar(a) { if (0) { var arguments = 3; } await 0; return arguments.length; }
async function asyncVarWithoutAwait() { var arguments; return arguments.length; }
async function asyncDefault(a = 1) { await 0; return eval("arguments.length"); }
async function* asyncGeneratorEval() { yield eval("arguments.length"); }
async function* asyncGeneratorVar() { var arguments; yield arguments.length; }
function ofOuterFunction() { return (async () => { await 0; return eval("arguments.length"); })(); }
function ofAsyncArrow() { return (async () => { await 0; var arguments; return typeof arguments; })(); }
async function asyncInBlockBesideVar() { await 0; var arguments = 1; { function arguments() { } } return typeof arguments; }
async function* asyncGeneratorInBlockBesideVar() { var arguments = 1; { function arguments() { } } yield typeof arguments; }
const object = {
    async method() { await 0; return eval("arguments.length"); },
    *generator() { yield eval("arguments.length"); },
};

let results;
(async () => {
    results = [
        await asyncEval(1, 2), await asyncVar(1, 2), await asyncVarWithoutAwait(1, 2), await asyncDefault(1, 2),
        (await asyncGeneratorEval(1, 2).next()).value, (await asyncGeneratorVar(1, 2).next()).value,
        await ofOuterFunction(1, 2), await ofAsyncArrow(1), await object.method(1, 2), object.generator(1, 2).next().value,
        await asyncInBlockBesideVar(1), (await asyncGeneratorInBlockBesideVar(1).next()).value,
    ];
})().catch(error => { results = [error]; });
drainMicrotasks();
shouldBe(results.join(), "2,2,2,2,2,2,2,undefined,2,2,function,function");
