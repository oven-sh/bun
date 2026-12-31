//@ runDefault
//@ runBytecodeCacheNoAssertion

// Bun: code that runs under a scope extension of the global object is compiled for it. The extension is a `with` scope
// behind the global scope: $vm.evaluateWithScopeExtension() adds one for one program, and node:vm's compileFunction()
// leaves one on its realm. A bare call of a function that is found on the extension has the extension as `this`; code
// that is compiled without an extension passes undefined in every bare call. So the two kinds of code are not
// interchangeable, and each case below runs one text both ways:
//   - a program, an indirect eval and a Function, where the code cache has the text of the other kind already;
//   - a program that the caller hands over compiled without an extension (evalTwiceFromTransientBytecodeCache);
//   - a nested function, whose body the parser skips the second time it parses a provider;
//   - a program whose disk cache has the text compiled without an extension (the bytecode-cache run).
// The bytecode-cache run is the one without --forceDiskCache=true: most texts here have no disk cache, and the one
// that has one must not take what the cache holds.

function nameOf(value) {
    if (value === extension)
        return "the extension";
    if (value === globalThis)
        return "globalThis";
    return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(`${what}: expected ${nameOf(expected)} but got ${nameOf(actual)}`);
}

var extension = {
    getThis() { return this; },
    getThisStrict() { "use strict"; return this; },
};

// The second argument is the extension; without it this is a plain evaluation of the program.
function run(program, scopeExtension) {
    return $vm.evaluateWithScopeExtension(program, scopeExtension);
}

// An expression that calls `callee` if a scope has it, and says so if none has. `tag` makes the text the case's own,
// and with it the entry of the code cache.
function call(callee, tag) {
    return `typeof ${callee} === 'function' ? ${callee}() : ${JSON.stringify(absent(callee, tag))}`;
}
function absent(callee, tag) {
    return `no ${callee} (${tag})`;
}

// Programs.
for (const [what, callee, wrap] of [
    ["program", "getThis", expression => expression],
    ["program that calls a strict function", "getThisStrict", expression => expression],
    ["strict program", "getThis", expression => `'use strict'; ${expression}`],
    ["function in a program", "getThis", expression => `(function () { return ${expression}; })()`],
    ["arrow function in a function in a program", "getThis", expression => `(function () { return (() => ${expression})(); })()`],
    ["method of a class in a program", "getThis", expression => `(new class { method() { return ${expression}; } }).method()`],
]) {
    {
        // Without the extension first, so that the code cache has the text compiled without one.
        const tag = `${what}, first without the extension`;
        const program = wrap(call(callee, tag));
        shouldBe(run(program), absent(callee, tag), `${tag}: without`);
        shouldBe(run(program, extension), extension, `${tag}: with`);
        shouldBe(run(program), absent(callee, tag), `${tag}: without again`);
        shouldBe(run(program, extension), extension, `${tag}: with again`);
    }
    {
        // The other way round.
        const tag = `${what}, first with the extension`;
        const program = wrap(call(callee, tag));
        shouldBe(run(program, extension), extension, `${tag}: with`);
        shouldBe(run(program), absent(callee, tag), `${tag}: without`);
        shouldBe(run(program, extension), extension, `${tag}: with again`);
    }
}

// Indirect eval and the Function constructor. The realm has the extension while the program around them runs.
for (const [what, make] of [
    ["indirect eval", expression => `(0, eval)(${JSON.stringify(expression)})`],
    ["function in an indirect eval", expression => `(0, eval)(${JSON.stringify(`(function () { return ${expression}; })()`)})`],
    ["Function", expression => `new Function(${JSON.stringify(`return ${expression};`)})()`],
]) {
    const program = make(call("getThis", what));
    shouldBe(run(program), absent("getThis", what), `${what}: without`);
    shouldBe(run(program, extension), extension, `${what}: with`);
    shouldBe(run(program), absent("getThis", what), `${what}: without again`);
    shouldBe(run(program, extension), extension, `${what}: with again`);
}

// A program that is handed over compiled. evalTwiceFromTransientBytecodeCache() compiles its text without an extension
// and evaluates that block twice: in this realm, which has the extension while the program around the call runs, and
// in a new realm, which has none. For the first of the two the text is compiled once more, from the provider whose
// functions the parser has seen before: it skips their bodies.
for (const [what, wrap] of [
    ["compiled program", expression => expression],
    ["function in a compiled program", expression => `(function () { return ${expression}; })()`],
    ["arrow function in a function in a compiled program", expression => `(function () { return (() => ${expression})(); })()`],
    ["function declared in a function in a compiled program", expression => `(function () { function inner() { return ${expression}; } return inner(); })()`],
]) {
    const program = `evalTwiceFromTransientBytecodeCache(${JSON.stringify(wrap(call("getThis", what)))})`;
    const [here, inNewRealm] = run(program, extension);
    shouldBe(here, extension, `${what}: with`);
    shouldBe(inNewRealm, absent("getThis", what), `${what}: in a new realm`);
    const [hereWithout, inSecondNewRealm] = run(program);
    shouldBe(hereWithout, absent("getThis", what), `${what}: without`);
    shouldBe(inSecondNewRealm, absent("getThis", what), `${what}: in a second new realm`);
}

// A `with` statement makes the code in it code for a `with` scope, whichever kind the program around it is. The parse
// of the program meets the inner function here, so its body is skipped when the function around it is compiled.
{
    const program = "(function () { with ({ getThis() { return this; }, marked: true }) { return (function () { return getThis().marked; })(); } })()";
    shouldBe(run(program), true, "function in a with statement: without");
    shouldBe(run(program, extension), true, "function in a with statement: with");
    const [here, inNewRealm] = run(`evalTwiceFromTransientBytecodeCache(${JSON.stringify(program)})`, extension);
    shouldBe(here, true, "function in a with statement of a compiled program: with");
    shouldBe(inNewRealm, true, "function in a with statement of a compiled program: in a new realm");
}

// A program with a disk cache. In a bytecode-cache run every text that loadString() evaluates has one, in a file named
// after the text and the file of the caller, so loadText() is the caller both times. The evaluation without an
// extension leaves code without one for the cache, and deleting all code writes it to the file and empties the code
// cache. The payload in the file does not say which kind of code it holds: the lookup under the extension decodes it,
// and must not take it. In the default run there is no file, and the text is compiled a second time.
function loadText(text) {
    return loadString(text);
}
{
    const what = "program with a disk cache";
    const text = call("getThis", what);
    shouldBe(loadText(text), absent("getThis", what), `${what}: without`);
    $vm.deleteAllCodeWhenIdle();
    setTimeout(() => {
        shouldBe(run(`loadText(${JSON.stringify(text)})`, extension), extension, `${what}: with`);
    }, 0);
}
