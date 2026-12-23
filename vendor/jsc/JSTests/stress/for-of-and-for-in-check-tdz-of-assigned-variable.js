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

function ofOfLet() { for (x of [1]); let x; }
function ofOfCaptured() { for (x of [1]); let x; return () => x; }
function ofOfConst() { for (x of [1]); const x = 1; }
function ofInLet() { for (x in { a: 1 }); let x; }
function ofInCaptured() { for (x in { a: 1 }); let x; return () => x; }
function ofOfClass() { for (x of [1]); class x { } }
function empty() { for (x of []); for (x in { }); let x = 1; return x; }
function after() { let x; for (x of [1, 2]); for (x in { a: 1 }); return x; }
function inClosure() { function inner() { for (x of [1]); } inner(); let x; }
function assignsToConst() { const x = 1; for (x of [1]); }

for (let i = 0; i < testLoopCount; ++i) {
    for (const function_ of [ofOfLet, ofOfCaptured, ofOfConst, ofInLet, ofInCaptured, ofOfClass, inClosure])
        shouldThrow(function_, ReferenceError);
    shouldThrow(assignsToConst, TypeError);
    shouldBe(empty(), 1);
    shouldBe(after(), "a");
}
