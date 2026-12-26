// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error("bad value " + message + ": " + actual + " expected: " + expected);
}

function charCodeAt(string, index) {
    return string.charCodeAt(index);
}
noInline(charCodeAt);

function codePointAt(string, index) {
    return string.codePointAt(index);
}
noInline(codePointAt);

function expectedCodePoint(units, index) {
    let lead = units[index];
    if (lead >= 0xd800 && lead <= 0xdbff && index + 1 < units.length) {
        let trail = units[index + 1];
        if (trail >= 0xdc00 && trail <= 0xdfff)
            return (lead - 0xd800) * 0x400 + (trail - 0xdc00) + 0x10000;
    }
    return lead;
}

const bases = [
    "ab\u{1f0a1}cd\u{1f0b2}e\ud83cxyz\u00e9",
    "abcdefghij\u00e9klm",
];

for (let iteration = 0; iteration < testLoopCount; iteration += 20) {
    for (const base of bases) {
        const baseUnits = [];
        for (let i = 0; i < base.length; ++i)
            baseUnits.push(base.charCodeAt(i));
        for (let start = 0; start < base.length; ++start) {
            for (let end = start; end <= base.length; end += 3) {
                const substring = base.slice(start, end);
                const units = baseUnits.slice(start, end);
                for (let i = 0; i <= substring.length; ++i) {
                    if (i < substring.length) {
                        shouldBe(charCodeAt(substring, i), units[i], `charCodeAt ${start} ${end} ${i}`);
                        shouldBe(codePointAt(substring, i), expectedCodePoint(units, i), `codePointAt ${start} ${end} ${i}`);
                    } else {
                        shouldBe(Number.isNaN(charCodeAt(substring, i)), true, `charCodeAt out of bounds ${start} ${end}`);
                        shouldBe(codePointAt(substring, i), undefined, `codePointAt out of bounds ${start} ${end}`);
                    }
                }
            }
        }
        const rope = base.slice(0, 3) + base.slice(3);
        shouldBe(charCodeAt(rope, 2), baseUnits[2], "rope charCodeAt");
        shouldBe(codePointAt(base.slice(1, 5) + "z", 1), expectedCodePoint(baseUnits.slice(1, 5).concat([0x7a]), 1), "rope codePointAt");
    }
}
