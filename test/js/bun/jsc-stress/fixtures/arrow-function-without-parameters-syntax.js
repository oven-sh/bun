// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${String(expected)} but got ${String(actual)}`);
}

function shouldThrowSyntaxError(source, message) {
    let error;
    try {
        new Function(source);
    } catch (e) {
        error = e;
    }
    if (!(error instanceof SyntaxError))
        throw new Error(`expected a SyntaxError for ${source} but got ${error}`);
    shouldBe(error.message, message);
}

shouldBe((() => 1)(), 1);
shouldBe((( ) => 2)(), 2);
shouldBe(((/* comment */) => 3)(), 3);
shouldBe((() => () => 4)()(), 4);
shouldBe((() => ({ a: 5 }))().a, 5);
shouldBe((() /* comment */ => 6)(), 6);
shouldBe((() => {}).toString(), "() => {}");

// Variables used in the body belong to the arrow function, and are captured from the outer function.
function capture(x) {
    let y = 1;
    return () => x + y++;
}
const captured = capture(10);
shouldBe(captured(), 11);
shouldBe(captured(), 12);
shouldBe(function () { return (() => arguments[0])(); }(7), 7);
shouldBe(function () { return (() => this.x)(); }.call({ x: 8 }), 8);

// "()" which does not start an arrow function is still an error.
shouldThrowSyntaxError("()", "Unexpected token ')'");
shouldThrowSyntaxError("return ()", "Unexpected token ')'");
shouldThrowSyntaxError("() + 1", "Unexpected token ')'");
shouldThrowSyntaxError("() = 1", "Unexpected token ')'");
shouldThrowSyntaxError("f(())", "Unexpected token ')'");
shouldThrowSyntaxError("()\n=> 1", "Unexpected token '=>'");
shouldThrowSyntaxError("(() => 1) = 2", "Left side of assignment is not a reference.");
shouldThrowSyntaxError("() =>", "Unexpected token '}'");
