function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

// PAUSE is a yield or an await. Each function is called with (undefined, 1).
const cases = [
    ["", "var arguments; const before = arguments.length; PAUSE; { function arguments() { } } return [before, typeof arguments];", "2,function"],
    ["", "var arguments; const get = () => arguments; { function arguments() { } } PAUSE; return typeof get();", "function"],
    ["get = () => arguments", "var arguments; { function arguments() { } } PAUSE; return [typeof get(), typeof arguments];", "object,function"],
    ["get = () => arguments", "var arguments = 9; PAUSE; return [typeof get(), arguments];", "object,9"],
    ["get = () => arguments", "var arguments; PAUSE; return get() === arguments;", "true"],
    ["get = () => arguments", "arguments = 9; PAUSE; return get();", "9"],
    ["set = value => arguments = value", "var arguments; set(9); PAUSE; return arguments.length;", "2"],
    ["a = arguments = 9", "var arguments; PAUSE; return arguments;", "9"],
    ["get = () => arguments, arguments", "const before = arguments; var arguments = 9; PAUSE; return [before, get(), arguments];", "1,1,9"],
    ["a, b", "var arguments; arguments[1] = 9; PAUSE; return b;", "9"],
    ["", "var arguments = 9; PAUSE; eval('var arguments'); return [delete arguments, arguments];", "false,9"],
];

const kinds = [
    ["function", "0", result => result],
    ["function*", "yield", generator => (generator.next(), generator.next().value)],
    ["async function", "await 0", promise => promise],
    ["async function*", "yield", generator => (generator.next(), generator.next().then(result => result.value))],
];

for (const [keyword, pause, finish] of kinds) {
    for (const [parameters, body, expected] of cases) {
        const source = `(${keyword} (${parameters}) { ${body.replace("PAUSE", pause)} })`;
        let outcome;
        Promise.resolve(finish((0, eval)(source)(undefined, 1))).then(value => { outcome = value; }, error => { outcome = error; });
        drainMicrotasks();
        shouldBe(`${source}: ${outcome}`, `${source}: ${expected}`);
    }
}

// The variable gets its value at the call, not at the first next().
let setArgumentsOfParameters;
function* startsLater(a = setArgumentsOfParameters = value => arguments = value) {
    var arguments;
    yield arguments.length;
    { function arguments() { } }
    yield typeof arguments;
}

for (let i = 0; i < testLoopCount; ++i) {
    const generator = startsLater(undefined, 1);
    setArgumentsOfParameters(9);
    shouldBe(generator.next().value, 2);
    shouldBe(generator.next().value, "function");
}
