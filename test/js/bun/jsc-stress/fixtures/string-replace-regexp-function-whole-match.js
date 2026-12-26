function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${String(expected)} but got ${String(actual)}`);
}

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`expected ${errorType.name} but got ${String(error)}`);
}

function replace(string, regExp, func) {
    return string.replace(regExp, func);
}
noInline(replace);

const nativeFunction = String.prototype.toUpperCase.call.bind(String.prototype.toUpperCase);

for (let i = 0; i < testLoopCount / 4; ++i) {
    // The whole string matches.
    shouldBe(replace("abc", /^.*$/, match => match), "abc");
    shouldBe(replace("abc", /^(a)(b)(c)$/, (match, a, b, c) => c + b + a + i), "cba" + i);
    shouldBe(replace("abc", /^.*$/, () => ""), "");
    shouldBe(replace("", /^$/, () => "x"), "x");
    shouldBe(replace("", /(?:)/, () => "x"), "x");
    shouldBe(replace("あい", /^.*$/, match => match + "う"), "あいう");
    shouldBe(replace("abc", /^(?<first>.)(?<rest>.*)$/, (match, a, b, offset, string, groups) => groups.rest + groups.first), "bca");
    shouldBe(replace("abc", /^.*$/, nativeFunction), "ABC");

    // "$" has no special meaning in the result of a function.
    shouldBe(replace("abc", /^.*$/, () => "$&$1"), "$&$1");

    // Results that are not strings are converted.
    shouldBe(replace("abc", /^.*$/, () => i), String(i));
    shouldBe(replace("abc", /^.*$/, () => undefined), "undefined");
    shouldBe(replace("abc", /^.*$/, () => ({ toString() { return "object"; } })), "object");
    shouldBe(replace("abc", /^.*$/, () => new String("wrapped")), "wrapped");

    // Only a part of the string matches.
    shouldBe(replace("abc", /^ab/, () => "x"), "xc");
    shouldBe(replace("abc", /bc$/, () => "x"), "ax");
    shouldBe(replace("abc", /b/, () => "x"), "axc");
    shouldBe(replace("abc", /(?:)/, () => "x"), "xabc");
    shouldBe(replace("abc", /$/, () => "x"), "abcx");
    shouldBe(replace("abc", /d/, () => "x"), "abc");

    // A global RegExp goes on after the first match.
    shouldBe(replace("abc", /^.*$/g, () => "x"), "x");
    shouldBe(replace("abc", /.*/g, () => "x"), "xx");
    shouldBe(replace("abc", /.*/g, nativeFunction), "ABC");
}

shouldThrow(() => replace("abc", /^.*$/, () => Symbol()), TypeError);
shouldThrow(() => replace("abc", /^.*$/, () => { throw new RangeError; }), RangeError);

// RegExp.lastMatch and friends are those of the last match, also one made in the function.
replace("abc", /^.*$/, match => { /z/.exec("xyz"); return match; });
shouldBe(RegExp.lastMatch, "z");
