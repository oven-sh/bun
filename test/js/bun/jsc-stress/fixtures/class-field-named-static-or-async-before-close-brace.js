// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function shouldHaveField(object, name) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    shouldBe(descriptor !== undefined, true);
    shouldBe(descriptor.value, undefined);
    shouldBe(descriptor.writable, true);
    shouldBe(descriptor.enumerable, true);
    shouldBe(descriptor.configurable, true);
}

function shouldThrowSyntaxError(source) {
    let error = null;
    try {
        (0, eval)(source);
    } catch (e) {
        error = e;
    }
    shouldBe(error instanceof SyntaxError, true);
}

// Instance field named "static".
{
    class C { static }
    shouldHaveField(new C, "static");
    shouldBe(Object.hasOwn(C, "static"), false);
    shouldBe(Object.hasOwn(C.prototype, "static"), false);
}
{
    class C {static}
    shouldHaveField(new C, "static");
}
{
    class C {
        static
    }
    shouldHaveField(new C, "static");
}
{
    class C { static /* comment */ }
    shouldHaveField(new C, "static");
}
{
    class C { static /*
    */ }
    shouldHaveField(new C, "static");
}
{
    class C {
        static // comment
    }
    shouldHaveField(new C, "static");
}
{
    class C { a; static }
    shouldHaveField(new C, "a");
    shouldHaveField(new C, "static");
}
{
    class C { m() { return 1; } static }
    shouldBe(new C().m(), 1);
    shouldHaveField(new C, "static");
}
{
    class C { static { this.block = 1; } static }
    shouldBe(C.block, 1);
    shouldHaveField(new C, "static");
}

// Instance field named "async".
{
    class C { async }
    shouldHaveField(new C, "async");
    shouldBe(Object.hasOwn(C, "async"), false);
    shouldBe(Object.hasOwn(C.prototype, "async"), false);
}
{
    class C {async}
    shouldHaveField(new C, "async");
}
{
    class C {
        async
    }
    shouldHaveField(new C, "async");
}
{
    class C { async /* comment */ }
    shouldHaveField(new C, "async");
}
{
    class C { async /*
    */ }
    shouldHaveField(new C, "async");
}
{
    class C {
        async // comment
    }
    shouldHaveField(new C, "async");
}
{
    class C { a; async }
    shouldHaveField(new C, "a");
    shouldHaveField(new C, "async");
}
{
    class C { m() { return 1; } async }
    shouldBe(new C().m(), 1);
    shouldHaveField(new C, "async");
}
{
    class C { static { this.block = 1; } async }
    shouldBe(C.block, 1);
    shouldHaveField(new C, "async");
}

// Static field named "static".
{
    class C { static static }
    shouldHaveField(C, "static");
    shouldBe(Object.hasOwn(new C, "static"), false);
}
{
    class C {
        static static
    }
    shouldHaveField(C, "static");
}
{
    class C {
        static
        static
    }
    shouldHaveField(C, "static");
    shouldBe(Object.hasOwn(new C, "static"), false);
}

// Static field named "async".
{
    class C { static async }
    shouldHaveField(C, "async");
    shouldBe(Object.hasOwn(new C, "async"), false);
}
{
    class C {
        static async
    }
    shouldHaveField(C, "async");
}
{
    class C {
        static
        async
    }
    shouldHaveField(C, "async");
    shouldBe(Object.hasOwn(new C, "async"), false);
}

// Both names in one class.
{
    class C { async; static }
    shouldHaveField(new C, "async");
    shouldHaveField(new C, "static");
}
{
    class C { static; async }
    shouldHaveField(new C, "static");
    shouldHaveField(new C, "async");
}
{
    class C { static static; async }
    shouldHaveField(C, "static");
    shouldHaveField(new C, "async");
}

// Derived classes.
{
    class Base { static }
    class Derived extends Base { async }
    shouldHaveField(new Derived, "static");
    shouldHaveField(new Derived, "async");
}

// Class expressions in functions and arrow functions.
{
    function makeStatic() { return class { static }; }
    function makeAsync() { return class { async }; }
    shouldHaveField(new (makeStatic()), "static");
    shouldHaveField(new (makeAsync()), "async");
}
{
    const makeStatic = () => class { static };
    const makeAsync = () => class { async };
    shouldHaveField(new (makeStatic()), "static");
    shouldHaveField(new (makeAsync()), "async");
}

// These were accepted already.
{
    class C { static; }
    shouldHaveField(new C, "static");
}
{
    class C { async; }
    shouldHaveField(new C, "async");
}
{
    class C { static = 1 }
    shouldBe(new C().static, 1);
}
{
    class C { async = 1 }
    shouldBe(new C().async, 1);
}
{
    class C { get }
    shouldHaveField(new C, "get");
}
{
    class C { set }
    shouldHaveField(new C, "set");
}

// "static" and "async" followed by "(" are method names.
{
    class C { static() { return 1; } }
    shouldBe(new C().static(), 1);
}
{
    class C { async() { return 1; } }
    shouldBe(new C().async(), 1);
}

// "static" and "async" followed by an element name are modifiers.
{
    class C { static m() { return 1; } }
    shouldBe(C.m(), 1);
}
{
    class C { async m() { } }
    shouldBe(new C().m() instanceof Promise, true);
}
{
    class C { static async m() { } }
    shouldBe(C.m() instanceof Promise, true);
}
{
    class C { async *m() { } }
    shouldBe(typeof new C().m().next, "function");
}

shouldThrowSyntaxError("class C { * }");
shouldThrowSyntaxError("class C { *static }");
shouldThrowSyntaxError("class C { *async }");
shouldThrowSyntaxError("class C { async * }");
shouldThrowSyntaxError("class C { async static }");
shouldThrowSyntaxError("class C { async async }");
shouldThrowSyntaxError("class C { static static static }");
shouldThrowSyntaxError("class C { static a b }");
shouldThrowSyntaxError("class C { static");
shouldThrowSyntaxError("class C { async");
