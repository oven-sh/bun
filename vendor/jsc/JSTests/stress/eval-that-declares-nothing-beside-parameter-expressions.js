function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

let parameter = "outside";
function withDefault(parameter = "default") {
    eval("1");
    return parameter;
}

function withRest(...parameter) {
    parameter.push(eval("2"));
    return parameter.join() + typeof parameter;
}

function writing(parameter = 1) {
    eval("1");
    parameter++;
    parameter += 2;
    return parameter;
}

function inClosure(parameter = 1) {
    let read = () => parameter;
    eval("1");
    parameter = 3;
    return read();
}

function withEvalInInnerFunction(parameter = 1) {
    function inner() { return eval("parameter + 1"); }
    return parameter + inner();
}

{
    const early = (name = 1) => {
        eval("1");
        return name;
    };
    let caught;
    try {
        caught = early();
    } catch (error) {
        caught = error;
    }
    shouldBe(caught, 1);
    let name = 2;
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(withDefault(), "default");
    shouldBe(withRest(1), "1,2object");
    shouldBe(writing(), 4);
    shouldBe(inClosure(), 3);
    shouldBe(withEvalInInnerFunction(), 3);
}
shouldBe(parameter, "outside");
