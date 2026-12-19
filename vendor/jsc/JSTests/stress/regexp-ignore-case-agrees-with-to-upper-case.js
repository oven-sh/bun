//@ runDefault
//@ runDefault("--useRegExpJIT=0")
// Without the u and v flags, i compares characters by toUppercase() (Canonicalize of 22.2.2.7.3), so YarrCanonicalizeUCS2.cpp has to agree with String.prototype.toUpperCase().
// That table and the one for the u and v flags are made from Source/JavaScriptCore/ucd, and toUpperCase() is ICU's, which can have a later version of Unicode. Characters that ucd doesn't have are
// left out here. ICU 79, with Unicode 18, has four such pairs: U+0277 U+A7DD, U+027C U+A7E2, U+AB4B U+AB6C and U+AB4C U+AB6D.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

const canonicalize = code => {
    const upper = String.fromCharCode(code).toUpperCase();
    if (upper.length !== 1)
        return code;
    const upperCode = upper.charCodeAt(0);
    return code >= 128 && upperCode < 128 ? code : upperCode;
};
const unassigned = /^\p{Cn}$/u;
const escaped = code => "\\u" + code.toString(16).padStart(4, "0");

const canonical = [];
const isAssigned = [];
const groups = new Map;
for (let code = 0; code <= 0xffff; ++code) {
    canonical.push(canonicalize(code));
    isAssigned.push(!unassigned.test(String.fromCharCode(code)));
    const group = groups.get(canonical[code]);
    if (group)
        group.push(code);
    else
        groups.set(canonical[code], [code]);
}
// What only ICU knows.
const isKnown = code => isAssigned[code] && groups.get(canonical[code]).every(other => isAssigned[other]);

// A back reference compares two characters of the subject, so one pattern asks about all pairs.
const areSame = /^(.)\1$/is;
const check = (code, other) => {
    if (other <= 0xffff && isKnown(code) && isKnown(other))
        shouldBe(areSame.test(String.fromCharCode(code, other)), canonical[code] === canonical[other], `${escaped(code)} and ${escaped(other)}`);
};
for (let code = 0; code <= 0xffff; ++code) {
    check(code, code + 1);
    check(code, code ^ 0x20);
}

// The same by a character and by classes, for every group of three or more and one in sixteen of the pairs.
let pairs = 0;
for (const group of groups.values()) {
    if (group.length === 1 || !group.every(isKnown))
        continue;
    for (const code of group) {
        for (const other of group)
            check(code, other);
    }
    if (group.length === 2 && pairs++ % 16)
        continue;
    for (const code of group) {
        const c = escaped(code);
        for (const pattern of [c, `[${c}]`, `[${c}-${c}]`, `[\\d${c}]`, `(?![^${c}])[^]`]) {
            const regExp = new RegExp(`^${pattern}$`, "i");
            for (const other of [...group, code - 1, code + 1, code ^ 0x20]) {
                if (other >= 0 && other <= 0xffff && !(other >= 0x30 && other <= 0x39) && isKnown(other))
                    shouldBe(regExp.test(String.fromCharCode(other)), canonical[other] === canonical[code], `/${pattern}/i on ${escaped(other)}`);
            }
        }
    }
}

const countMatches = regExp => {
    let count = 0;
    for (let code = 0; code <= 0xffff; ++code)
        count += regExp.test(String.fromCharCode(code));
    return count;
};
shouldBe(countMatches(/[\wĀ-Ȁ]/i), 345, "/[\\w\\u0100-\\u0200]/i");
shouldBe(countMatches(/[\wĀ-Ȁ]/iu), 346, "/[\\w\\u0100-\\u0200]/iu");
shouldBe(countMatches(/[\wĀ-Ȁ]/iv), 346, "/[\\w\\u0100-\\u0200]/iv");

// The pairs that Unicode 16 and 17 added.
for (const [lower, upper] of [["ƛ", "Ƛ"], ["ɤ", "Ɤ"], ["ᲊ", "Ᲊ"], ["ꟍ", "Ꟍ"], ["꟏", "꟎"], ["ꟓ", "꟒"], ["ꟕ", "꟔"], ["ꟛ", "Ꟛ"]]) {
    for (const flags of ["i", "iu", "iv"]) {
        shouldBe(new RegExp(`^${lower}$`, flags).test(upper), true, `${lower} with ${flags}`);
        shouldBe(new RegExp(`^[${upper}]$`, flags).test(lower), true, `${upper} with ${flags}`);
    }
}

// Those that Unicode 18 adds: with and without the u flag alike.
for (const [lower, upper] of [["ɷ", "꟝"], ["ɼ", "꟢"], ["ꭋ", "꭬"], ["ꭌ", "꭭"]])
    shouldBe(new RegExp(`^${lower}$`, "i").test(upper), new RegExp(`^${lower}$`, "iu").test(upper), `${escaped(lower.charCodeAt(0))} with i and iu`);
