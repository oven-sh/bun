// A back reference reads the text of its group, not where that lies: a search that has failed fails again from the same position wherever the same text was captured, and may not where another was.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

function shouldMatch(pattern, subject, expected) {
    const match = pattern.exec(subject);
    shouldBe(match && JSON.stringify([match.index, ...match]), expected && JSON.stringify(expected), `${pattern}`);
}

// Read in 16,384 ways, so that the table is asked.
const middle = "bc".repeat(7);

// Every attempt captures at another place.
for (const unit of ["<!-", "<é-", "<あ-", "<\u{1f600}-"]) {
    const text = unit.repeat(300) + "<";
    shouldBe(/(.?)(?:.|b)+(?:(?!\1).)*\s/.test(text), false, unit);
    shouldBe(/(.?)(?:.|b)+(?:(?!\1).)*\s/u.test(text), false, unit);
    shouldBe(/(.)(?:.|b)+(?!\1)\s/i.test(text), false, unit);
}
shouldMatch(/(.)(?:.|b)+\1~/, "<!-".repeat(300) + "#-~", [2, "-" + "<!-".repeat(299) + "#-~", "-"]);

// Texts that differ in their last unit or their length, around the longest that stands for its bounds.
for (const length of [1, 2, 3, 4, 6, 7, 8, 9]) {
    for (const letter of ["x", "é", "あ"]) {
        const text = letter.repeat(length - 1);
        const pattern = new RegExp(`(?:^|;)(${letter}{${length - 1}}[pq])(?:[bc]|b|c)*;\\1$`);
        shouldBe(pattern.exec(`${text}p;${text}q${middle};${text}q`)?.index, length, `${pattern}, the second`);
        shouldBe(pattern.exec(`${text}p${middle};${text}q`), null, `${pattern}, none`);
    }
    const x = "x".repeat(length), shorter = "x".repeat(length - 1);
    shouldMatch(new RegExp(`^(x*)x*(?:[bc]|b|c)*\\1!$`), x + middle + shorter + "!", [0, x + middle + shorter + "!", shorter]);
}
shouldMatch(/^(\0*)\0*(?:[bc]|b|c)*\1!$/, "\0\0\0" + middle + "\0!", [0, "\0\0\0" + middle + "\0!", "\0"]);
shouldMatch(/^(\0+)\0*(?:[bc]|b|c)*\1!$/, "\0\0\0" + middle + "!", null);

// Nothing captured reads as nothing.
shouldMatch(/^(?:(a)|a)(?:[bc]|b|c)*\1!$/, "a" + middle + "!", [0, "a" + middle + "!", null]);
shouldMatch(/^(?:(a)|())(?:a|)(?:[bc]|b|c)*\1\2!$/, "a" + middle + "!", [0, "a" + middle + "!", null, ""]);

// Two groups, and groups that are captured again.
shouldMatch(/^(a|ab)(b|)(?:[bc]|b|c)*\2\1$/, "ab" + middle + "dba", null);
shouldMatch(/^(a|ab)(b|)(?:[bc]|b|c)*-\2\1$/, "ab" + middle + "-ba", [0, "ab" + middle + "-ba", "a", "b"]);
shouldMatch(/^(?:(a|b)(?:[cd]|c|d)*-\1)+$/, "acd-a" + "bcd-b" + "add-a", [0, "acd-abcd-badd-a", "a"]);
shouldMatch(/^(?:(a|b)(?:[cd]|c|d)*-\1)+$/, "acd-a" + "bcd-b" + "add-b", null);

// Of a group that is still open only the start is known.
shouldMatch(/^(?:(\w+?)=\1;?)+$/, "ab=ab;abab=abab;b=b", [0, "ab=ab;abab=abab;b=b", "b"]);
shouldMatch(/^(?:([ab]+)=\1;?)+$/, "ab=ab;abab=abab;b=a", null);

// The halves of a surrogate pair.
shouldMatch(/(\ud83d)(?:[bc]|b|c)*\1!/, "\ud83d" + middle + "\ud83d!", [0, "\ud83d" + middle + "\ud83d!", "\ud83d"]);
shouldMatch(/(\ud83d)(?:[bc]|b|c)*\1!/u, "\ud83d" + middle + "\u{1f600}!", null);
shouldMatch(/(.)(?:[bc]|b|c)*\1!/u, "\u{1f600}" + middle + "\u{1f601}\u{1f600}" + middle + "\u{1f600}!", [middle.length + 4, "\u{1f600}" + middle + "\u{1f600}!", "\u{1f600}"]);

// A lookbehind.
shouldMatch(/(?<=^(.)(?:[bc]|b|c)*)\1!/, "a" + middle + "a!", [middle.length + 1, "a!", "a"]);
shouldMatch(/(?<=\1(?:[bc]|b|c)*(a|d))!/, "d" + middle + "a!", null);
