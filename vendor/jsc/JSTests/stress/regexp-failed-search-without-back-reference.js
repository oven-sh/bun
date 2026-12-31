//@ runDefault("--useRegExpJIT=0")
// A search that has failed before it read a back reference fails again at the same position, whatever the groups hold. One that has read it may not.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

function shouldMatch(pattern, subject, expected) {
    const match = pattern.exec(subject);
    shouldBe(match && JSON.stringify([match.index, ...match]), expected && JSON.stringify(expected), `${pattern}`);
}

const middle = "bc".repeat(30);

// The same positions are searched from once for each length of the group.
shouldMatch(/^(a*)a*(?:[bc]|b|c)*\1$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*\1$/i, "aaa" + middle + "A", [0, "aaa" + middle + "A", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*\1$/iu, "aaa" + middle + "A", [0, "aaa" + middle + "A", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*(?:\1|e)$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*(?:\1){2}$/, "aaa" + middle + "aa", [0, "aaa" + middle + "aa", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*\1$/, "aaa" + middle + "d", null);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*\1$/, "aaa" + middle + "aあ", null);
shouldMatch(/^(?:(a)|a)(?:[bc]|b|c)*\1$/, "a" + middle, [0, "a" + middle, undefined]);
shouldMatch(/^(?<n>a*)a*(?:[bc]|b|c)*\k<n>$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "a"]);
shouldMatch(/^(?:(?<n>a*)|(?<n>d*))a*(?:[bc]|b|c){4}\k<n>$/, "aaabcbca", [0, "aaabcbca", "a", undefined]);

// Inside of lookarounds.
shouldMatch(/^(a*)a*(?:[bc]|b|c)*(?=\1$)/, "aaa" + middle + "a", [0, "aaa" + middle, "a"]);
shouldMatch(/^(a*)a*(?=(?:[bc]|b|c)*\1$)/, "aaa" + middle + "a", [0, "aaa", "a"]);
shouldMatch(/^(a*?)a*(?:[bc]|b|c)*(?!\1a)aa$/, "aaa" + middle + "aa", [0, "aaa" + middle + "aa", "aa"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*a(?<=c\1)$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*a(?<=C\1)$/i, "aaa" + middle + "A", [0, "aaa" + middle + "A", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*a(?<=c\1d*)$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "a"]);
shouldMatch(/^(a*)a*(?:[bc]|b|c)*a(?<!a\1)(?<!cb*\1\1)$/, "aaa" + middle + "a", [0, "aaa" + middle + "a", "aaa"]);

// These fail in front of the reference, and take time in proportion to the length of the subject.
shouldBe("- ".repeat(8000).concat("a").search(/((?:(?![ab]).)*)$(?:(?!\1)(?!(?=a)b).)*/iv), 16001, "group in front of the end");
shouldBe("<!-".repeat(1500).search(/(?:(?<n>(?:(?!😀)\S)*)((?!^)(?:a|b|.))?((?=[ab])\S)*\s+((?!😀)\S)*((?:(?<=\1)(?:a|b|.))+?))|\bb/i), -1, "reference in a lookbehind");
shouldBe(("<!-".repeat(1500) + "é").search(/((?!-)[^x])+((?:(?<!(?=a)b).)*)(?:(?<='')(?<=\bq).){2,}a((?:(?!\1).){0,5})/), -1, "reference in a negative lookahead");
shouldBe(("ab".repeat(5000) + "é").search(/((?:(?!x$)[^])*?)(?:(?![ab])\w){2,}(?:(?!\1)[\s\S])?.*/i), -1, "reference in an optional group");

// Runs that pass by the places where the search has failed. They end, and soon.
shouldBe(/(?=(a+)+b\1)a/.test("a".repeat(300000)), false, "runs in a lookahead");
shouldBe(/^(a+)+b\1/.test("a".repeat(300000)), false, "runs in front of a reference");
