// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": bad value " + JSON.stringify(actual) + " expected " + JSON.stringify(expected));
}

function trimStar(string) { return string.replace(/^\s*|\s*$/g, ''); }
function trimPlus(string) { return string.replace(/^\s+|\s+$/g, ''); }
function trimStarAll(string) { return string.replaceAll(/^\s*|\s*$/g, ''); }
function trimPlusUnicode(string) { return string.replace(/^\s+|\s+$/gu, ''); }
function trimReversed(string) { return string.replace(/\s+$|^\s+/g, ''); }
function trimStarNonGlobal(string) { return string.replace(/^\s*|\s*$/, ''); }

function referenceTrim(string, plus) {
    let left = 0;
    let right = string.length;
    let lastMatch = null;
    let leftContext = null;
    const isSpace = (c) => /\s/.test(c);
    while (left < string.length && isSpace(string[left]))
        left++;
    while (right > left && isSpace(string[right - 1]))
        right--;
    if (plus) {
        if (!left && right === string.length)
            return { result: string, lastMatch: null };
        if (right < string.length && left < string.length)
            return { result: string.slice(left, right), lastMatch: string.slice(right), leftContext: string.slice(0, right) };
        return { result: string.slice(left, right), lastMatch: string.slice(0, left), leftContext: "" };
    }
    return { result: string.slice(left, right), lastMatch: "", leftContext: string };
}

const inputs = [
    "", " ", "   ", "a", " a", "a ", " a ", "  ab  cd  ", "\t\n\u00a0x\u3000\ufeff", "x\u2028", "a b", "\u00a0\u00a0",
    "\u3042 \u3044", " \u3042\u3044 ", "no-spaces-at-all", "\r\n\v\f", "\u00a0x\u00a0",
];

function makeRope(string) {
    if (string.length < 2)
        return string;
    return string.slice(0, 1) + string.slice(1);
}

function makeSubstring(string) {
    return ("_" + string + "_").slice(1, -1);
}

const subjectMakers = [(string) => string, makeRope, makeSubstring];

for (let i = 0; i < testLoopCount; ++i) {
    const input = inputs[i % inputs.length];
    const makeSubject = subjectMakers[Math.floor(i / inputs.length) % subjectMakers.length];
    const subject = () => makeSubject(input);

    const star = referenceTrim(input, false);
    "sentinel".match(/sentinel/);
    shouldBe(trimStar(subject()), star.result, "star " + JSON.stringify(input));
    shouldBe(RegExp.lastMatch, star.lastMatch, "star lastMatch " + JSON.stringify(input));
    shouldBe(RegExp.leftContext, star.leftContext, "star leftContext " + JSON.stringify(input));
    shouldBe(trimStarAll(subject()), star.result, "star replaceAll " + JSON.stringify(input));

    const plus = referenceTrim(input, true);
    "sentinel".match(/sentinel/);
    shouldBe(trimPlus(subject()), plus.result, "plus " + JSON.stringify(input));
    if (plus.lastMatch === null)
        shouldBe(RegExp.lastMatch, "sentinel", "plus lastMatch untouched " + JSON.stringify(input));
    else {
        shouldBe(RegExp.lastMatch, plus.lastMatch, "plus lastMatch " + JSON.stringify(input));
        shouldBe(RegExp.leftContext, plus.leftContext, "plus leftContext " + JSON.stringify(input));
    }

    shouldBe(trimPlusUnicode(input), plus.result, "plus unicode " + JSON.stringify(input));
    shouldBe(trimReversed(input), plus.result, "reversed " + JSON.stringify(input));
    shouldBe(trimStarNonGlobal(input), input.replace(/^\s*/, ''), "star non-global " + JSON.stringify(input));

    const regExp = /^\s+|\s+$/g;
    regExp.lastIndex = 3;
    shouldBe("  x  ".replace(regExp, ''), "x", "lastIndex reset");
    shouldBe(regExp.lastIndex, 0, "lastIndex after replace");
}
