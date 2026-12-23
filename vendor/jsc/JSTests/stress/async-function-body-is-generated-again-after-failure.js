//@ requireOptions("--maxPerThreadStackUsage=786432")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function outcomeOf(promise) {
    let outcome;
    promise.then(value => { outcome = value; }, error => { outcome = error; });
    drainMicrotasks();
    return outcome;
}

// Arguments take the same room on the stack in every tier, which frames do not.
function argumentsThatFill(partOfStack) {
    return new Array(Math.floor(jscOptions().maxPerThreadStackUsage * partOfStack / 8)).fill(1);
}

// Deep for the bytecode generator, and never run.
function deepExpression(terms) {
    return `a${"*a".repeat(terms)}`;
}

let functions = 0;
function makeAsyncFunction(terms) {
    return (0, eval)(`(async function (a) { /* ${functions++} */ await 0; return a || ${deepExpression(terms)}; })`);
}

let mostTerms = 0;
for (let step = 1 << 13; step >= 1 && step > mostTerms / 256; step /= 2) {
    if (outcomeOf(makeAsyncFunction(mostTerms + step)(1)) === 1)
        mostTerms += step;
}

// The stack is nearly empty at the first call, and the body needs nearly all of it.
const asyncFunction = makeAsyncFunction(mostTerms * .99);
for (let i = 0; i < 2; ++i)
    shouldBe(outcomeOf(asyncFunction(...argumentsThatFill(1 / 32))) instanceof RangeError, true);
shouldBe(outcomeOf(asyncFunction(1)), 1);

// The stack is mostly full at the first call. Later calls have room for the locals that live across an await.
const body = `{ const b = a + 1, c = { a }; await 0; const d = [b]; await 0; return this.base + b + c.a + d[0]; a = ${deepExpression(mostTerms / 3)}; }`;
for (const source of [`async function (a) ${body}`, `({ async method(a = 0) ${body} }).method`, `async a => ${body}`]) {
    const object = { base: 10 };
    object.run = new Function(`return ${source}`).call(object);
    shouldBe(outcomeOf(object.run(...argumentsThatFill(2 / 3))) instanceof RangeError, true);

    const suspended = object.run(1);
    fullGC();
    shouldBe(outcomeOf(suspended), 15);

    const results = outcomeOf(Promise.all(Array.from({ length: testLoopCount }, (_, i) => object.run(i))));
    results.forEach((result, i) => shouldBe(result, 3 * i + 12));
}
