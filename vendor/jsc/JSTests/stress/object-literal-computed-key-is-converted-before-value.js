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

let name;
const key = { toString() { return name; } };
function change() { name = "changed"; return 1; }

function ofCall() { name = "first"; return { [key]: change() }; }
function ofAssignment() { name = "first"; return { [key]: name = "changed" }; }
function ofProperty() {
    const object = { c: 1 };
    const deletes = { toString() { delete object.c; return "key"; } };
    return { [deletes]: object.c };
}
function ofVariableInDeadZone() {
    const events = [];
    const logs = { toString() { events.push("key"); return "key"; } };
    try {
        ({ [logs]: variable });
    } catch (error) {
        events.push(error.name);
    }
    let variable;
    return events.join();
}
class Derived extends Object {
    constructor(events) {
        const logs = { toString() { events.push("key"); return "key"; } };
        try {
            ({ [logs]: this });
        } catch (error) {
            events.push(error.name);
        }
        super();
    }
}
function ofThisBeforeSuper() {
    const events = [];
    new Derived(events);
    return events.join();
}
function ofLocal() {
    let variable = 1;
    return { [key]: variable };
}
function ofNumber(index) { return { [index]: change() }; }

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(Object.keys(ofCall())[0], "first");
    shouldBe(Object.keys(ofAssignment())[0], "first");
    shouldBe(Object.keys(ofNumber(i & 7))[0], String(i & 7));
    shouldBe(ofProperty().key, undefined);
    shouldBe(ofVariableInDeadZone(), "key,ReferenceError");
    shouldBe(ofThisBeforeSuper(), "key,ReferenceError");
    shouldBe(Object.values(ofLocal())[0], 1);
    shouldBe(ofNumber(1.5)[1.5], 1);
}
shouldThrow(() => ({ [{ toString() { throw new RangeError; } }]: (() => { throw new SyntaxError; })() }), RangeError);
