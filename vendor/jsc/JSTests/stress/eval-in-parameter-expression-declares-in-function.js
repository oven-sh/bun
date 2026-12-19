function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldThrow(callback, errorType) {
    let error;
    try {
        callback();
    } catch (caught) {
        error = caught;
    }
    shouldBe(error instanceof errorType, true);
}

function ofFunction(a = eval("var inFunction = 1"), read = () => inFunction) {
    return inFunction + read();
}

const ofArrow = (a = eval("var inArrow = 1"), read = () => inArrow) => inArrow + read();

const ofArrowWithArguments = (a = eval("var arguments = 'parameter'"), read = () => arguments) => {
    var arguments = "body";
    return arguments + read();
};

function besideVariableOfBody(a = eval("var shared = 1"), read = () => shared) {
    var shared = 2;
    return shared * 10 + read();
}

function ofFunctionDeclaration(a = eval("function declared() { return 3 }")) {
    return declared();
}

function ofDestructuring({ b = eval("var inPattern = 4") }) {
    return inPattern;
}

function* ofGenerator(a = eval("var inGenerator = 5")) {
    yield inGenerator;
    yield eval("inGenerator = 6");
    yield inGenerator;
}

function inBodyBesideParameter(a = 1, read = () => a) {
    eval("var a = 5");
    let before = a * 10 + read();
    a = 6;
    return before * 100 + a * 10 + read();
}

function inBodyBesidePattern({ a }) {
    eval("var a = 5; function b() { return a }");
    return a + b();
}

function inBodyBesideArguments(a = 1) {
    eval("var arguments = 5");
    return arguments;
}

function inBodyAfterClosure(a = 1) {
    let read = () => a;
    let before = read();
    eval("var a = 5");
    return before * 10 + read();
}

let fromAsync = [];
async function ofAsync(a = eval("var inAsync = 7")) {
    await 1;
    fromAsync.push(inAsync);
}

const ofAsyncArrow = async (a = eval("var inAsyncArrow = 8")) => {
    await 1;
    fromAsync.push(inAsyncArrow);
};

function ofOuter() {
    let call = (a = eval("var inner = 1")) => inner;
    return call() + typeof inner;
}

function shadowing() {
    var name = "outer";
    let call = (a = eval("var name = 'inner'"), read = () => name) => {
        let before = read();
        eval("var name = 'body'");
        return before + read() + name;
    };
    return call() + name;
}

function conflicting(parameter = eval("var parameter = 1")) { }

function ofStrict(a = eval("'use strict'; var inStrict = 1")) {
    return typeof inStrict;
}

function withoutParameter([] = eval("var inEmptyPattern = []")) {
    return inEmptyPattern.length;
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(ofFunction(), 2);
    shouldBe(ofArrow(), 2);
    if (i > 100)
        continue;
    shouldBe(ofArrowWithArguments(), "bodyparameter");
    shouldBe(besideVariableOfBody(), 21);
    shouldBe(ofFunctionDeclaration(), 3);
    shouldBe(ofDestructuring({}), 4);
    shouldBe([...ofGenerator()].join(), "5,6,6");
    shouldBe(ofOuter(), "1undefined");
    shouldBe(shadowing(), "innerinnerbodyouter");
    shouldBe(ofStrict(), "undefined");
    shouldBe(inBodyBesideParameter(), 5161);
    shouldBe(inBodyBesidePattern({ a: 1 }), 10);
    shouldBe(inBodyBesideArguments(), 5);
    shouldBe(inBodyAfterClosure(), 15);
    shouldThrow(conflicting, SyntaxError);
    shouldThrow(withoutParameter, TypeError);
}

ofAsync();
ofAsyncArrow();
drainMicrotasks();
shouldBe(fromAsync.join(), "7,8");

for (const name of ["inFunction", "inArrow", "shared", "declared", "inPattern", "inGenerator", "inAsync", "inAsyncArrow", "inEmptyPattern"])
    shouldBe(name in globalThis, false);
shouldBe(globalThis.arguments !== "parameter", true);
