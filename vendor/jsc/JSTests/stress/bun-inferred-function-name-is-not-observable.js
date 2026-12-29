//@ defaultRun
//@ runBytecodeCache("--diskCachePayloadIsPersistentForTesting=1")

// A function expression or an arrow function that is assigned to a property (`foo.bar = function () { }`) has no name:
// an assignment names an anonymous function only where it assigns to a variable. Since WebKit/WebKit@cbae84d00b the
// engine keeps the name of the property with such a function (UnlinkedFunctionExecutable::ecmaOrInferredName()), for
// the symbolic breakpoints of the inspector. No script sees it: `name` is the empty string, and the function's frame in
// a stack has no name. That holds for a function that was decoded from the bytecode cache too, as every function here
// is in the second run of the bytecode-cache modes: its record says with a bit of the header that the name it holds is
// an inferred one (CachedFunctionExecutable::IsInferredName).

function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(`${what}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
}

// A literal does name the function of its property: `qux` is the name of that function, for scripts too.
var foo = { qux: function () { return new Error(); } };
foo.bar = function () { return new Error(); };
foo.baz = () => new Error();

// The same in a function. Its code is a part of the cache of its own, and the functions that it makes are decoded with it.
function make() {
    var object = { qux: function () { return new Error(); } };
    object.bar = function () { return new Error(); };
    object.baz = () => new Error();
    return object;
}

function check(fn, name, what) {
    shouldBe(fn.name, name, `name of ${what}`);
    shouldBe(Object.getOwnPropertyDescriptor(fn, "name").value, name, `own property "name" of ${what}`);
    shouldBe(fn.bind().name, `bound ${name}`, `name of ${what} when bound`);
    // The first line of a stack is the frame of the function that made the error: its name, "@" and the error's position.
    const error = fn();
    shouldBe(error.stack.split("\n")[0], `${name}@${error.sourceURL}:${error.line}:${error.column}`, `frame of ${what}`);
}

for (const [object, where] of [[foo, "global code"], [make(), "a function"]]) {
    check(object.bar, "", `the function expression assigned to a property in ${where}`);
    check(object.baz, "", `the arrow function assigned to a property in ${where}`);
    check(object.qux, "qux", `the function of a literal's property in ${where}`);
}
