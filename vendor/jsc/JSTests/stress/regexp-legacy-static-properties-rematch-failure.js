// Bun: upstream runs this in every mode. It expects the second match, the one that RegExp.lastParen, RegExp.$1 and the setter of RegExp.input start for the captures, to run out of stack.
// The code of an image makes that match within --maxRegExpStackSize, so nothing throws. So does a flat program, which takes no two groups of one name: upstream's pattern has none.
//@ $skipModes << "regexp-image-mode".to_sym
//@ requireOptions("--maxRegExpStackSize=65536")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function shouldThrowRangeError(func) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof RangeError))
        throw new Error(`expected RangeError but got ${error}`);
}

const string = "a".repeat(2000) + "c";
// Bun: upstream's pattern ends behind the repeated (x)?. Where the JIT runs out of stack, the flat program finds the match of that one. It takes no two groups of one name, so this one still runs out.
const regExp = new RegExp("(?:(?!(?:a|b)*d)a)*c" + "(x)?".repeat(1600) + "(?:(?<n>y)|(?<n>z))?");

if (regExp.test(string)) {
    shouldBe(RegExp.lastMatch, string);
    for (const name of ["lastParen", "$1"])
        shouldThrowRangeError(() => RegExp[name]);
    shouldBe(RegExp.leftContext, "");
    shouldBe(RegExp.rightContext, "");
    shouldThrowRangeError(() => { RegExp.input = "x"; });
    shouldBe(RegExp.input, string);
}

shouldBe(/b(c)d/.test("abcde"), true);
shouldBe(RegExp.lastMatch, "bcd");
shouldBe(RegExp.lastParen, "c");
shouldBe(RegExp.$1, "c");
shouldBe(RegExp.leftContext, "a");
shouldBe(RegExp.rightContext, "e");
shouldBe(RegExp.input, "abcde");
