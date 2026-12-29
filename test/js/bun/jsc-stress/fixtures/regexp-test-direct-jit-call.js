// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function shouldThrow(func, errorType, message) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(message + ": expected " + errorType.name + " but got " + error);
}

function testString(regExp, input) {
    return regExp.test(input);
}
noInline(testString);

function testUntyped(regExp, input) {
    return regExp.test(input);
}
noInline(testUntyped);

function searchString(input, regExp) {
    return input.search(regExp);
}
noInline(searchString);

function resetLegacyStatics() {
    /(z)/.exec("_z_");
}
noInline(resetLegacyStatics);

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

const sources = [
    ["^(?:break|case|catch|continue|do|else|for|function|if|in|new|this|var|while)$", ""],
    ["a(b)c", ""],
    ["abc", ""],
    ["^$", ""],
    ["\\d+", ""],
    ["(?:a|b)*c", ""],
    ["((a)|b)+c", ""],
    ["(a)\\1", ""],
    ["X", "i"],
    ["\u3042", ""],
    ["a", "g"],
    ["b(\\d)", "g"],
    ["a", "y"],
    ["b", "gy"],
    ["^(?:in|do)$", "m"],
    ["\\w+", "u"],
    ["(?:a*)+b", ""],
    ["(?:a*)+b", "g"],
    ["(?<=a)b", ""],
    ["(?<=a)b", "g"],
];

const inputs = ["", "abc", "xxabcxx", "ab", "aa", "this", "thisx", "while", "123", "a1234b", "ababac", "bbbb", "b1b2", "x", "\u3042\u3044", "zzz", "do", "x\ndo"];

const inputKinds = [unchanged, freshSubstring, substringOf16BitBase, concatRope];

const cases = [];
for (const [source, flags] of sources) {
    for (const input of inputs) {
        for (let lastIndex of [0, 1, 3, -1, 2.5]) {
            if (lastIndex && !/[gy]/.test(flags))
                continue;
            const reference = new RegExp(source, flags);
            reference.lastIndex = lastIndex;
            const expectedMatch = reference.exec(input);
            const expectedLastIndex = reference.lastIndex;
            const searchReference = new RegExp(source, flags);
            searchReference.lastIndex = 0;
            const expectedSearchMatch = searchReference.exec(input);
            cases.push({ source, flags, input, lastIndex, expectedMatch, expectedLastIndex, expectedSearchMatch });
        }
    }
}
resetLegacyStatics();

function checkLegacyStatics(description, input, expectedMatch) {
    if (expectedMatch) {
        shouldBe(RegExp.lastMatch, expectedMatch[0], description + " RegExp.lastMatch");
        shouldBe(RegExp.leftContext, input.slice(0, expectedMatch.index), description + " RegExp.leftContext");
        shouldBe(RegExp.rightContext, input.slice(expectedMatch.index + expectedMatch[0].length), description + " RegExp.rightContext");
        shouldBe(RegExp.input, input, description + " RegExp.input");
        shouldBe(RegExp.$1, expectedMatch[1] ?? "", description + " RegExp.$1");
    } else {
        shouldBe(RegExp.lastMatch, "z", description + " RegExp.lastMatch should be untouched");
        shouldBe(RegExp.$1, "z", description + " RegExp.$1 should be untouched");
    }
}

for (let i = 0; i < testLoopCount; ++i) {
    const input = inputs[i % inputs.length];
    const [source, flags] = sources[i % sources.length];
    const kind = inputKinds[i % inputKinds.length];
    testString(new RegExp(source, flags), kind(input));
    testUntyped(new RegExp(source, flags), i % 7 ? kind(input) : i);
    searchString(kind(input), new RegExp(source, flags));
}

for (let iteration = 0; iteration < 3; ++iteration) {
    for (const { source, flags, input: originalInput, lastIndex, expectedMatch, expectedLastIndex, expectedSearchMatch } of cases) {
        for (const kind of inputKinds) {
            for (const test of [testString, testUntyped]) {
                const input = kind(originalInput);
                const regExp = new RegExp(source, flags);
                regExp.lastIndex = lastIndex;
                const description = test.name + ": /" + source + "/" + flags + ".test(" + kind.name + "(" + JSON.stringify(originalInput) + ")) from " + lastIndex;
                resetLegacyStatics();
                shouldBe(test(regExp, input), !!expectedMatch, description);
                shouldBe(regExp.lastIndex, expectedLastIndex, description + " lastIndex");
                checkLegacyStatics(description, input, expectedMatch);
            }

            const input = kind(originalInput);
            const regExp = new RegExp(source, flags);
            regExp.lastIndex = lastIndex;
            const description = kind.name + "(" + JSON.stringify(originalInput) + ").search(/" + source + "/" + flags + ")";
            resetLegacyStatics();
            shouldBe(searchString(input, regExp), expectedSearchMatch ? expectedSearchMatch.index : -1, description);
            shouldBe(regExp.lastIndex, lastIndex, description + " lastIndex");
            checkLegacyStatics(description, input, expectedSearchMatch);
        }
    }
}

{
    const regExp = /[b]/;
    let valueOfCount = 0;
    regExp.lastIndex = { valueOf() { ++valueOfCount; return 0; } };
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(testString(regExp, "abc"), true, "lastIndex object");
    shouldBe(valueOfCount, testLoopCount, "lastIndex valueOf count");
}

{
    const global = /[a]/g;
    Object.defineProperty(global, "lastIndex", { value: 0, writable: false });
    const nonGlobal = /[a]/;
    Object.defineProperty(nonGlobal, "lastIndex", { value: 0, writable: false });
    const shortGlobal = /[a]b/g;
    Object.defineProperty(shortGlobal, "lastIndex", { value: 1, writable: false });
    for (let i = 0; i < testLoopCount; ++i) {
        shouldThrow(() => testString(global, "xxa"), TypeError, "non-writable lastIndex on a global RegExp");
        shouldBe(global.lastIndex, 0, "non-writable lastIndex");
        shouldBe(testString(nonGlobal, "xxa"), true, "non-writable lastIndex on a non-global RegExp");
        shouldBe(searchString("xxa", nonGlobal), 2, "search with non-writable lastIndex");
        shouldThrow(() => testString(shortGlobal, "a"), TypeError, "non-writable lastIndex on a global RegExp with a too short input");
        shouldBe(shortGlobal.lastIndex, 1, "non-writable lastIndex with a too short input");
    }
}

{
    const toStringObject = { toString() { return "xxabc"; } };
    for (let i = 0; i < testLoopCount; ++i) {
        shouldBe(testUntyped(/a(b)c/, toStringObject), true, "object input");
        shouldBe(RegExp.$1, "b", "object input RegExp.$1");
        shouldBe(RegExp.input, "xxabc", "object input RegExp.input");
        shouldBe(testUntyped(/^\d+$/, i), true, "number input");
    }
}

function concatAndResolve(left, right) {
    const result = left + right;
    if (result.charCodeAt(0) !== 0x71)
        throw new Error("bad concat");
    return result;
}
noInline(concatAndResolve);

{
    const atoms = { };
    const sixteenBit = ("qrs\u0100").slice(0, 3) + "tuvw";
    if (sixteenBit.charCodeAt(0) !== 0x71)
        throw new Error("bad 16-bit string");
    atoms[sixteenBit] = true;
    for (let i = 0; i < testLoopCount; ++i) {
        const base = concatAndResolve("qrst", "uvw");
        const testInput = base.slice(1, 5);
        const searchInput = base.slice(1, 5);
        shouldBe(atoms[base], true, "atomizing the base");
        shouldBe(testString(/r[s]t/, testInput), true, "substring whose base became 16-bit");
        shouldBe(searchString(searchInput, /s[t]u/), 1, "search on a substring whose base became 16-bit");
    }
}
