// @bun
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

const atomSource = "hello";
const nonLatin1Source = "\u3042(b)";
const phases = [
    ["a(b)c", "", [["xxabcxx", 2, "b"], ["xyz", -1]]],
    ["x(y)z", "", [["xxabcxx", -1], ["axyzb", 1, "y"]]],
    [atomSource, "", [["say hello", 4, ""], ["help", -1]]],
    [nonLatin1Source, "", [["abc", -1], ["\u3042b", 0, "b"]]],
    ["(\\d)", "g", [["ab12", 2, "1"], ["abc", -1]]],
    ["a(b)c", "", [["xxabcxx", 2, "b"], ["abd", -1]]],
];

const iterationsAfterTierUp = testLoopCount >> 2;
const regExp = /a(b)c/;
for (let phase = 0; phase < phases.length; ++phase) {
    const [source, flags, inputs] = phases[phase];
    const cases = inputs.map(([input, expectedIndex, expectedGroup]) =>
        ({ input, expectedIndex, expectedGroup, description: "/" + source + "/" + flags + " on " + JSON.stringify(input) }));
    regExp.compile(source, flags);
    const iterations = phase ? iterationsAfterTierUp : testLoopCount;
    for (let i = 0; i < iterations; ++i) {
        const { input, expectedIndex, expectedGroup, description } = cases[i % cases.length];

        regExp.lastIndex = 0;
        shouldBe(testString(regExp, input), expectedIndex !== -1, "test " + description);
        if (expectedIndex !== -1) {
            shouldBe(RegExp.$1, expectedGroup, "test " + description + " RegExp.$1");
            shouldBe(RegExp.leftContext, input.slice(0, expectedIndex), "test " + description + " RegExp.leftContext");
        }
        if (flags === "g")
            shouldBe(regExp.lastIndex, expectedIndex === -1 ? 0 : expectedIndex + 1, "test " + description + " lastIndex");

        regExp.lastIndex = 0;
        shouldBe(searchString(input, regExp), expectedIndex, "search " + description);
        shouldBe(regExp.lastIndex, 0, "search " + description + " lastIndex");
    }
}
