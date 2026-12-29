// @bun
//@ runDefault("--validateBytecode=1")
// Bytecode scope-register depth verification must not fail on break/continue/finally jumps inside try blocks.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function testBreakCatchClosure() {
    let result = 0;
    do {
        const value = 42;
        const capture = () => value;
        try {
            break;
        } catch (e) {
            result = (() => capture())();
        }
    } while (false);
    return result;
}
shouldBe(testBreakCatchClosure(), 0);

function testBreakEmptyCatchTrailingClosure() {
    let i = 0;
    while (i < 4) {
        try {
            break;
        } catch (e) {}
        const a = (() => 1)();
        const b = (() => a)();
        i += b;
    }
    return i;
}
shouldBe(testBreakEmptyCatchTrailingClosure(), 0);

function testThrowAndBreakInSameTry(shouldThrow) {
    let caught = 0;
    while (true) {
        const x = 7;
        const getX = () => x;
        try {
            if (shouldThrow)
                throw new Error("boom");
            break;
        } catch (e) {
            caught = (() => getX())();
            break;
        }
    }
    return caught;
}
shouldBe(testThrowAndBreakInSameTry(false), 0);
shouldBe(testThrowAndBreakInSameTry(true), 7);

function testContinueInLoopWithLexicalScope() {
    let sum = 0;
    for (let i = 0; i < 3; i++) {
        const captured = i;
        const fn = () => captured;
        try {
            if (i === 1)
                continue;
            if (i === 2)
                throw new Error("catch me");
        } catch (e) {
            sum += (() => fn())();
        }
        sum += fn();
    }
    return sum;
}
shouldBe(testContinueInLoopWithLexicalScope(), 4);

function testBreakThroughInnerFinallyInsideOuterTry(shouldThrow) {
    let seen = [];
    outer: for (let i = 0; i < 2; i++) {
        const x = i + 10;
        const getX = () => x;
        try {
            if (shouldThrow)
                throw new Error("outer");
            try {
                break outer;
            } finally {
                seen.push("finally");
            }
        } catch (e) {
            seen.push((() => getX())());
        }
    }
    return seen.join(",");
}
shouldBe(testBreakThroughInnerFinallyInsideOuterTry(false), "finally");
shouldBe(testBreakThroughInnerFinallyInsideOuterTry(true), "10,11");

function testNestedLexicalScopeLabeledBreak(shouldThrow) {
    let result = -1;
    outer: {
        const a = 1;
        const getA = () => a;
        {
            const b = 2;
            const getB = () => b;
            try {
                if (shouldThrow)
                    throw new Error("nested");
                break outer;
            } catch (e) {
                result = (() => getA() + getB())();
            }
        }
    }
    return result;
}
shouldBe(testNestedLexicalScopeLabeledBreak(false), -1);
shouldBe(testNestedLexicalScopeLabeledBreak(true), 3);
