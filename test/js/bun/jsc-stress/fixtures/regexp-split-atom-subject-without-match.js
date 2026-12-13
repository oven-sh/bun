// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${actual}, expected ${expected}`);
}

// Property names are atoms. The subjects outnumber the entries of the split cache, so that most of the splits miss it.
const subjects = [];
for (let i = 0; i < 600; ++i) {
    subjects.push(Object.keys({ ["key" + i]: i })[0]);
    subjects.push(Object.keys({ ["キー" + i]: i })[0]);
    subjects.push(Object.keys({ ["kあ" + i]: i })[0]);
}

function split(string, regExp) {
    return string.split(regExp);
}
noInline(split);

for (let i = 0; i < testLoopCount; ++i) {
    const subject = subjects[i % subjects.length];

    const whole = split(subject, /[.\[\]]/);
    shouldBe(whole.length, 1);
    shouldBe(whole[0], subject);
    shouldBe(whole.indexOf(subject), 0);
    shouldBe(whole.includes(subject), true);
    shouldBe({ [subject]: i }[whole[0]], i);

    // A capture can span the whole subject too.
    const captured = split(subject, /^(.+)$/);
    shouldBe(captured.length, 3);
    shouldBe(captured[0], "");
    shouldBe(captured[1], subject);
    shouldBe(captured[2], "");
}
