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

function ownBinding(a = () => arguments) { var arguments = [9]; return [a().length, arguments[0]].join(); }
function startsAsArguments(a = () => arguments) { var arguments; return a() === arguments; }
function inLoop(a = () => arguments) { for (var arguments of [1, 2]); return [typeof a(), arguments].join(); }
function withoutVar(a = () => arguments) { arguments = 5; return a(); }
function usedByDefault(a = arguments.length) { var arguments; return a + typeof arguments; }
function declared(a = () => arguments) { return [typeof a(), typeof arguments].join(); function arguments() { } }
function parameter(arguments, b = () => arguments) { var arguments = 2; return [b(), arguments].join(); }
function captured(a = () => arguments) { var arguments = 1; return [typeof a(), (() => arguments)()].join(); }
function evaluated(a = 1) { var arguments; return eval("arguments.length"); }
const arrow = (a = 1) => { var arguments; return typeof arguments; };

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(ownBinding(undefined, 1), "2,9");
    shouldBe(startsAsArguments(), true);
    shouldBe(inLoop(), "object,2");
    shouldBe(withoutVar(), 5);
    shouldBe(usedByDefault(undefined, 1), "2object");
    shouldBe(declared(), "object,function");
    shouldBe(parameter(1), "1,2");
    shouldBe(captured(), "object,1");
    shouldBe(evaluated(1, 2), 2);
    shouldBe(arrow(), "undefined");
}
