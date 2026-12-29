// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function shouldThrowSyntaxError(source) {
    let error = null;
    try {
        new Function(source);
    } catch (e) {
        error = e;
    }
    if (!(error instanceof SyntaxError))
        throw new Error(`expected a SyntaxError for: ${source}`);
}

// `*`, `async` and `async *` must be followed by a method, not by a spread.
for (const modifier of ["*", "async", "async *"]) {
    for (const literal of [
        `{ ${modifier} ...x }`,
        `{ ${modifier} ...x, b: 1 }`,
        `{ a: 1, ${modifier} ...x }`,
        `{ ...x, ${modifier} ...x }`,
        `{ a: { ${modifier} ...x } }`,
    ]) {
        shouldThrowSyntaxError(`return ${literal};`);
        shouldThrowSyntaxError(`"use strict"; return ${literal};`);
        shouldThrowSyntaxError(`function f() { return ${literal}; }`);
        shouldThrowSyntaxError(`function* f() { return ${literal}; }`);
        shouldThrowSyntaxError(`async function f() { return ${literal}; }`);
        shouldThrowSyntaxError(`return () => (${literal});`);
    }
}

// These are still valid.
const x = { p: 1 };
const async = { q: 2 };
shouldBe(JSON.stringify({ ...x }), `{"p":1}`);
shouldBe(JSON.stringify({ ...async }), `{"q":2}`);
shouldBe(JSON.stringify({ async, ...x }), `{"async":{"q":2},"p":1}`);
shouldBe(JSON.stringify({ async: 1, ...x }), `{"async":1,"p":1}`);
shouldBe(JSON.stringify({ async() { }, ...x }), `{"p":1}`);
shouldBe(JSON.stringify({ *g() { }, ...x, async a() { }, ...async, async *ag() { } }), `{"p":1,"q":2}`);
