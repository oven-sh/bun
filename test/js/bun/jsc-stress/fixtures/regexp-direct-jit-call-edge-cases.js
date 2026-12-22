// @bun
//@ defaultRun; runDefault("--useRegExpJIT=0")

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function testString(regExp, input) {
    return regExp.test(input);
}
noInline(testString);

function searchString(input, regExp) {
    return input.search(regExp);
}
noInline(searchString);

function searchUntyped(regExp, input) {
    return regExp[Symbol.search](input);
}
noInline(searchUntyped);

function resetLegacyStatics() {
    /(z)/.exec("_z_");
}
noInline(resetLegacyStatics);

function checkLegacyStatics(description, input, expectedMatch) {
    if (expectedMatch) {
        shouldBe(RegExp.lastMatch, expectedMatch[0], description + " RegExp.lastMatch");
        shouldBe(RegExp.leftContext, input.slice(0, expectedMatch.index), description + " RegExp.leftContext");
        shouldBe(RegExp.input, input, description + " RegExp.input");
        shouldBe(RegExp.$1, expectedMatch[1] ?? "", description + " RegExp.$1");
    } else {
        shouldBe(RegExp.lastMatch, "z", description + " RegExp.lastMatch should be untouched");
        shouldBe(RegExp.$1, "z", description + " RegExp.$1 should be untouched");
    }
}

{
    const patternsYarrJITAbortsOn = [
        ["(?:a*)+b", ""],
        ["(?:a*)+b", "g"],
        ["(?:a*)+b", "y"],
        ["(\\s*)?x", ""],
        ["(\\s*)?x", "g"],
        ["y(x*)*", "g"],
        ["^(?:x*)+y", ""],
        ["(a*)*b", "y"],
    ];
    const inputs = ["b", "xb", "aab", "x", " x", "ax", "yxx", "q", "", "xxy"];

    const cases = [];
    for (const [source, flags] of patternsYarrJITAbortsOn) {
        for (const input of inputs) {
            for (const lastIndex of flags ? [0, 1, 2] : [0]) {
                const reference = new RegExp(source, flags);
                reference.lastIndex = lastIndex;
                const expectedMatch = reference.exec(input);
                const expectedLastIndex = reference.lastIndex;
                const expectedSearchMatch = new RegExp(source, flags).exec(input);
                const description = "/" + source + "/" + flags + " on " + JSON.stringify(input) + " from " + lastIndex;
                cases.push({ regExp: new RegExp(source, flags), input, lastIndex, expectedMatch, expectedLastIndex, expectedSearchMatch, description });
            }
        }
    }
    resetLegacyStatics();

    for (let i = 0; i < testLoopCount; ++i) {
        const c = cases[i % cases.length];

        c.regExp.lastIndex = c.lastIndex;
        resetLegacyStatics();
        shouldBe(testString(c.regExp, c.input), !!c.expectedMatch, "test " + c.description);
        shouldBe(c.regExp.lastIndex, c.expectedLastIndex, "test lastIndex " + c.description);
        checkLegacyStatics("test " + c.description, c.input, c.expectedMatch);

        c.regExp.lastIndex = c.lastIndex;
        resetLegacyStatics();
        shouldBe(searchString(c.input, c.regExp), c.expectedSearchMatch ? c.expectedSearchMatch.index : -1, "search " + c.description);
        shouldBe(c.regExp.lastIndex, c.lastIndex, "search lastIndex " + c.description);
        checkLegacyStatics("search " + c.description, c.input, c.expectedSearchMatch);
    }
}

{
    let toStringCalls = 0;
    const toStringObject = {
        toString() {
            ++toStringCalls;
            return "xxb7y";
        }
    };
    const inputs = [
        ["xxb7y", 3, "7"],
        ["nothing", -1],
        [123, 0, "1"],
        [9.5, 0, "9"],
        [true, -1],
        [undefined, -1],
        [null, -1],
        [toStringObject, 3, "7"],
        [new String("ab3"), 2, "3"],
    ];

    const cases = [];
    for (const flags of ["", "g", "y"]) {
        const regExp = new RegExp("(\\d)", flags);
        for (const [input, index, expectedGroup] of inputs) {
            const inputString = input === toStringObject ? "xxb7y" : String(input);
            const expectedIndex = flags === "y" && index ? -1 : index;
            const description = "/(\\d)/" + flags + "[Symbol.search](" + inputString + ")";
            cases.push({ regExp, input, inputString, expectedIndex, expectedGroup, description });
        }
    }

    for (let i = 0; i < testLoopCount; ++i) {
        const c = cases[i % cases.length];
        c.regExp.lastIndex = 5;
        resetLegacyStatics();
        const callsBefore = toStringCalls;
        shouldBe(searchUntyped(c.regExp, c.input), c.expectedIndex, c.description);
        shouldBe(c.regExp.lastIndex, 5, c.description + " lastIndex");
        shouldBe(toStringCalls - callsBefore, c.input === toStringObject ? 1 : 0, c.description + " toString calls");
        if (c.expectedIndex === -1) {
            shouldBe(RegExp.lastMatch, "z", c.description + " RegExp.lastMatch should be untouched");
            continue;
        }
        shouldBe(RegExp.lastMatch, c.expectedGroup, c.description + " RegExp.lastMatch");
        shouldBe(RegExp.$1, c.expectedGroup, c.description + " RegExp.$1");
        shouldBe(RegExp.input, c.inputString, c.description + " RegExp.input");
    }
}

const constantStickyDigits = /(\d)(\d)?/y;
const constantAnchoredBackreference = /^([ab])\1c/;
const constantMinimumSizeBackreference = /([a-z])\1xyz/;

function testStickyDigitsAt(input, lastIndex) {
    constantStickyDigits.lastIndex = lastIndex;
    return constantStickyDigits.test(input);
}
noInline(testStickyDigitsAt);

function testAnchoredBackreference(input) {
    return constantAnchoredBackreference.test(input);
}
noInline(testAnchoredBackreference);

function testMinimumSizeBackreference(input) {
    return constantMinimumSizeBackreference.test(input);
}
noInline(testMinimumSizeBackreference);

function surround(input) {
    return "#" + input + "#";
}
noInline(surround);

function freshSubstring(input) {
    const base = surround(input);
    if (base.charCodeAt(0) !== 0x23)
        throw new Error("bad base");
    return base.slice(1, 1 + input.length);
}
noInline(freshSubstring);

function surroundWith16Bit(input) {
    return "\u0100" + input + "\u0100";
}
noInline(surroundWith16Bit);

function substringOf16BitBase(input) {
    const base = surroundWith16Bit(input);
    if (base.charCodeAt(0) !== 0x100)
        throw new Error("bad base");
    return base.slice(1, 1 + input.length);
}
noInline(substringOf16BitBase);

function concatRope(input) {
    if (!input.length)
        return input;
    return input.slice(0, 1) + surround(input).slice(2, 1 + input.length);
}
noInline(concatRope);

function unchanged(input) {
    return input;
}

{
    const inputKinds = [unchanged, freshSubstring, substringOf16BitBase, concatRope];
    const stickyInput = "a12b3";
    const sticky16BitInput = "a12\u01003";
    const stickyCases = [
        [stickyInput, 0, null, null, 0],
        [stickyInput, 1, "12", "1", 3],
        [stickyInput, 3, null, null, 0],
        [stickyInput, 4, "3", "3", 5],
        [stickyInput, stickyInput.length, null, null, 0],
        [stickyInput, stickyInput.length + 1, null, null, 0],
        [sticky16BitInput, 1, "12", "1", 3],
        [sticky16BitInput, 3, null, null, 0],
    ].map(([source, lastIndex, expectedMatch, expectedGroup, expectedLastIndex]) =>
        ({ source, lastIndex, expectedMatch, expectedGroup, expectedLastIndex, description: "/(\\d)(\\d)?/y.test(" + JSON.stringify(source) + ") from " + lastIndex }));
    const makeCases = (pattern, cases) => cases.map(([source, expectedMatch, expectedGroup]) =>
        ({ source, expectedMatch, expectedGroup, description: pattern + ".test(" + JSON.stringify(source) + ")" }));
    const anchoredCases = makeCases("/^([ab])\\1c/", [
        ["aac", "aac", "a"],
        ["bbcz", "bbc", "b"],
        ["abc", null],
        ["cab", null],
        ["", null],
        ["a", null],
        ["aac\u0100", "aac", "a"],
        ["\u0100ab", null],
    ]);
    const minimumSizeCases = makeCases("/([a-z])\\1xyz/", [
        ["abc", null],
        ["qqxyz", "qqxyz", "q"],
        ["-aaxyz", "aaxyz", "a"],
        ["aaxy", null],
        ["zzxyzaa", "zzxyz", "z"],
        ["\u0100qqxyz", "qqxyz", "q"],
        ["\u0100a", null],
    ]);

    function check(c, result) {
        shouldBe(result, !!c.expectedMatch, c.description);
        shouldBe(RegExp.lastMatch, c.expectedMatch ?? "z", c.description + " RegExp.lastMatch");
        shouldBe(RegExp.$1, c.expectedGroup ?? "z", c.description + " RegExp.$1");
    }

    for (let i = 0; i < testLoopCount; ++i) {
        const sticky = stickyCases[i % stickyCases.length];
        const stickyKind = inputKinds[Math.floor(i / stickyCases.length) % inputKinds.length];
        resetLegacyStatics();
        check(sticky, testStickyDigitsAt(stickyKind(sticky.source), sticky.lastIndex));
        shouldBe(constantStickyDigits.lastIndex, sticky.expectedLastIndex, sticky.description + " lastIndex");

        const anchored = anchoredCases[i % anchoredCases.length];
        const anchoredKind = inputKinds[Math.floor(i / anchoredCases.length) % inputKinds.length];
        resetLegacyStatics();
        check(anchored, testAnchoredBackreference(anchoredKind(anchored.source)));

        const minimumSize = minimumSizeCases[i % minimumSizeCases.length];
        const minimumSizeKind = inputKinds[Math.floor(i / minimumSizeCases.length) % inputKinds.length];
        resetLegacyStatics();
        check(minimumSize, testMinimumSizeBackreference(minimumSizeKind(minimumSize.source)));
    }
}
