//@ runDefault

function shouldBe(actual, expected, text) {
    if (actual !== expected)
        throw new Error(`bad value: ${JSON.stringify(actual)}, expected: ${JSON.stringify(expected)}, text: ${JSON.stringify(text)}`);
}

function removeOneByOne(text, character) {
    let result = "";
    for (let i = 0; i < text.length; ++i) {
        if (text[i] !== character)
            result += text[i];
    }
    return result;
}

const patterns = [["a", /a/g], ["\xe9", /\xe9/g], ["Ж", /Ж/g]];
for (const [character, pattern] of patterns) {
    for (const filler of ["b", "\xff", "ж", "Ė", "ᘄ"]) {
        for (const gap of [1, 2, 3, 7, 8, 9, 15, 16, 17, 33, 70]) {
            const unit = character + filler.repeat(gap - 1);
            for (const length of [1, 2, 7, 8, 9, 15, 16, 17, 31, 32, 33, 100]) {
                for (const start of [0, 1, 5]) {
                    const text = filler.repeat(start) + unit.repeat(Math.ceil(length / gap)).slice(0, length);
                    "x".match(/x/);
                    shouldBe(text.replace(pattern, ""), removeOneByOne(text, character), text);
                    shouldBe(RegExp.lastMatch, character, text);
                    shouldBe(RegExp.leftContext, text.slice(0, text.lastIndexOf(character)), text);
                }
            }
        }
        const text = filler.repeat(40);
        "x".match(/x/);
        shouldBe(text.replace(pattern, ""), text, text);
        shouldBe(RegExp.lastMatch, "x", text);
    }
}

shouldBe("abcЖ".replace(/š/g, ""), "abcЖ");
shouldBe("a".replace(/š/g, ""), "a");
