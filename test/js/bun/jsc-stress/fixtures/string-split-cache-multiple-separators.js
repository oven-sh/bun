// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected: ${expected}`);
}

const subjects = {
    "a,b;c|d": {
        ",": ["a", "b;c|d"],
        ";": ["a,b", "c|d"],
        "|": ["a,b;c", "d"],
        "a": ["", ",b;c|d"],
        "a,b;c|d": ["", ""],
        "x": ["a,b;c|d"],
    },
    ",": {
        ",": ["", ""],
        "a": [","],
        "a,b;c|d": [","],
    },
    "ab": {
        "": ["a", "b"],
        "a": ["", "b"],
        "b": ["a", ""],
        "ab": ["", ""],
    },
    // The subject and the separator of the previous entries, swapped.
    "a": {
        "ab": ["a"],
        "a,b;c|d": ["a"],
        "a": ["", ""],
    },
    "\u3042\u3044\u3046": {
        "\u3042": ["", "\u3044\u3046"],
        "\u3044": ["\u3042", "\u3046"],
        "\u3046": ["\u3042\u3044", ""],
    },
};

function test(subject, separator) {
    return subject.split(separator);
}
noInline(test);

// More pairs than the cache has entries.
for (let i = 0; i < 30; ++i) {
    subjects[`p${i},q${i};r${i}|s${i}`] = {
        ",": [`p${i}`, `q${i};r${i}|s${i}`],
        ";": [`p${i},q${i}`, `r${i}|s${i}`],
        "|": [`p${i},q${i};r${i}`, `s${i}`],
    };
}

for (let i = 0; i < 4; ++i) {
    for (const subject in subjects) {
        for (const separator in subjects[subject]) {
            const expected = JSON.stringify(subjects[subject][separator]);
            const array = test(subject, separator);
            shouldBe(JSON.stringify(array), expected);

            // A cached result must not see a write to an array that was made from it.
            array[0] = "modified";
            array.push("modified");
            shouldBe(JSON.stringify(test(subject, separator)), expected);
        }
    }
    if (i === 1)
        fullGC();
}
