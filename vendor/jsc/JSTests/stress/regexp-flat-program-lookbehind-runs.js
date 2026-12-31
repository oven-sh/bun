//@ runDefault("--validateRegExpFlatProgram=1", "--useRegExpJIT=0")
// The shell compares each match of the flat program with the bytecode's.

const behinds = ["a+", "a*", ".+", "\\s*x", "x\\s*", "a.*", "a.*?", "^\\s*", "^a*", "^.*b", "\\b\\w+", "\\b\\w+\\s", "\\b\\w*", "\\Ba+", "[^a]*a", "[^\\n]*a.*?b", "a.*b.*c", "a.*?b.*?c", "[ab]*[bc]*a", "\\w+\\W+", "(a)b*c*", "(?:a|b)c*", "x|a.*|\\bb+", "\\d{2,}", "a{1,3}b*", "=\\s*", "\"[^\"]*", "//.*", "中.*", "[^中]*a", "(?=.*c)a.*", "(?<=a*)b+"];
const subjects = ["", "a", "aaaa", "abcabc", "a b  c\nx = 12; // a bc", " x   x\n  ab ab", "x=\"abc\" y= \"c\"", "cab cab abcab\n\nabc 123 b", "a中b c中aab", "bbb ccc aab abc"];
const tails = ["", "b", "\\w", "\\b", "c?"];

for (let behind of behinds) {
    for (let begin of ["(?<=", "(?<!"]) {
        for (let tail of tails) {
            for (let flags of ["g", "gm", "gi", "gu", "gs"]) {
                let regExp = new RegExp(begin + behind + ")" + tail, flags);
                for (let subject of subjects)
                    subject.replace(regExp, "$&|");
            }
        }
    }
}

function shouldBe(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(JSON.stringify(actual) + " instead of " + JSON.stringify(expected));
}

shouldBe("a = 1 // b a\na".replace(new RegExp("(?<!//.*)a", "g"), "X"), "X = 1 // b a\nX");
shouldBe("key:   12, other: 3".match(new RegExp("(?<=key:\\s*)\\d+", "g")), ["12"]);
shouldBe("aXbXcX".replace(new RegExp("(?<=a.*b.*)X", "g"), "_"), "aXb_c_");
shouldBe("  x\n y z".replace(new RegExp("(?<=^\\s*)\\S", "gm"), "_"), "  _\n _ z");

// Long enough that the steps run out and the match is made again.
let line = "a" + "xb".repeat(3000);
shouldBe(line.match(new RegExp("(?<=a.*)b", "g")).length, 3000);
shouldBe(line.match(new RegExp("(?<=c.*)b", "g")), null);
shouldBe(line.match(new RegExp("(?<=a.*x.*x.*)b", "g")).length, 2999);

// One attempt, which the first unit may rule out.
for (let source of ["(\\s+)|([a-z]+)|(\\d+)", "\\b", "", "$", "(?=b)", "a?$", "^a|b", "[^\\x00-\\xff]", "\u{1f600}", "(?:)b"]) {
    for (let flags of ["y", "yi", "yu", "ym", ""]) {
        let regExp = new RegExp(flags.includes("y") ? source : "^(?:" + source + ")", flags);
        for (let subject of ["", "a", "B", "b1 a", "中", "\u{1f600}b", "\na"]) {
            for (let index = 0; index <= subject.length; ++index) {
                regExp.lastIndex = index;
                regExp.exec(subject);
            }
        }
    }
}

// Every attempt captures another word.
let words = Array.from({ length: 300 }, (_, i) => "w" + i).join(" ");
let repeated = new RegExp("\\b(\\w+)\\b(?:\\s\\w+)*?\\s\\1\\b");
shouldBe(repeated.test(words), false);
shouldBe(repeated.exec(words + " w7").index, words.indexOf("w7"));
