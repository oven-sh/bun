// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

function shouldThrowSyntaxError(source, expectedMessage) {
    let error = null;
    try {
        (0, eval)(source);
    } catch (e) {
        error = e;
    }
    shouldBe(String(error), `SyntaxError: ${expectedMessage}`, source);
}

// A labelled break may target any label declared in the same static block.
for (const [body, expected] of [
    ["a: break a; log.push(1);", "1"],
    ["a: { log.push(1); if (log.length) break a; log.push(2); } log.push(3);", "1,3"],
    ["a: { let x = 1; { const y = 2; break a; } log.push(1); } log.push(2);", "2"],
    ["a: if (true) { break a; log.push(1); } log.push(2);", "2"],
    ["a: try { break a; } finally { log.push(1); } log.push(2);", "1,2"],
    ["a: try { throw 1; } catch { break a; } log.push(1);", "1"],
    ["a: { b: { break a; } log.push(1); } log.push(2);", "2"],
    ["a: { b: { break b; } log.push(1); } log.push(2);", "1,2"],
    ["a: { for (;;) { break a; } log.push(1); } log.push(2);", "2"],
    ["a: for (;;) { switch (1) { case 1: break a; } } log.push(1);", "1"],
    ["a: { break a\n } log.push(1);", "1"],
]) {
    shouldBe((0, eval)(`(function() { let log = []; ${body} return log.join(); })()`), expected, `function: ${body}`);
    shouldBe((0, eval)(`(function() { let log = []; class C { static { ${body} } } return log.join(); })()`), expected, `static block: ${body}`);
    shouldBe((0, eval)(`(function() { let log = []; a: { class C { static { ${body.replaceAll(/\ba\b/g, "c")} } } } return log.join(); })()`), expected, `static block inside a label: ${body}`);
}

// Labels outside the static block, or inside a nested one, are not visible.
shouldThrowSyntaxError("x: { class C { static { break x; } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("x: for (;;) { class C { static { break x; } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("x: for (;;) { class C { static { { break x; } } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("x: for (;;) { class C { static { for (;;) { break x; } } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("class C { static { x: { class D { static { break x; } } } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("class C { static { x: { (() => { break x; })(); } } }", "Cannot use the undeclared label 'x'.");
shouldThrowSyntaxError("class C { static { x: { } break x; } }", "Cannot use the undeclared label 'x'.");

// An unlabelled break still needs a loop or a switch in the same static block.
shouldThrowSyntaxError("class C { static { x: { break; } } }", "'break' cannot cross static block boundary.");
shouldThrowSyntaxError("for (;;) { class C { static { x: { break; } } } }", "'break' cannot cross static block boundary.");
shouldThrowSyntaxError("class C { static { x: { break\nx; } } }", "'break' cannot cross static block boundary.");

// A label on a block is still not a target for continue.
shouldThrowSyntaxError("class C { static { for (;;) { x: { continue x; } } } }", "Cannot continue to the label 'x' as it is not targeting a loop.");
