// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected: ${expected}`);
}

// Use eval so that every expression starts at line 13, column 1 of its own source.
function createClass(expression) {
    return eval(`(class {
        #field;
        #method() { }
        get #getter() { }
        set #setter(value) { }
        static #staticField;
        static #staticMethod() { }
        static get #staticGetter() { }

        static test(value, thing) {
            const holder = Object({ value });
            return (\n${expression});
        }
    })`);
}

function shouldThrow(C, expression, value, message) {
    let error;
    try {
        C.test.call(value, value, value);
    } catch (e) {
        error = e;
    }
    shouldBe(String(error), `TypeError: ${message}`);

    // The error points at the right-hand side.
    shouldBe(error.line, 13);
    shouldBe(error.column, expression.lastIndexOf(" ") + 2);
}

for (const name of ["#field", "#method", "#getter", "#setter", "#staticField"]) {
    for (const operand of ["this", "value", "holder.value", "42"]) {
        const expression = `${name} in ${operand}`;
        shouldThrow(createClass(expression), expression, null, `${operand} is not an Object. (evaluating '${expression}')`);
    }

    // "thing" contains "in", so the message describes the value instead of quoting the operand.
    const expression = `${name} in thing`;
    shouldThrow(createClass(expression), expression, null, `null is not an Object. (evaluating '${expression}')`);
}

for (const expression of ["#staticMethod in this", "#staticGetter in this"])
    shouldThrow(createClass(expression), expression, null, "Cannot access static private method or accessor of a non-Object");

for (const expression of ["#field in value", "#method in value"]) {
    const C = createClass(expression);
    noInline(C.test);

    const instance = new C;
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(C.test(instance), true);

    for (const value of ["string", 42])
        shouldThrow(C, expression, value, `value is not an Object. (evaluating '${expression}')`);
}
