// Without the u and v flags, i compares characters by toUppercase() (Canonicalize of 22.2.2.7.3), so YarrCanonicalizeUCS2.cpp has to agree with String.prototype.toUpperCase().
// ICU may know characters that the engine's own Unicode tables don't know yet. Those aren't asked about.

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
const isUnassigned = code => /^\p{Cn}$/u.test(String.fromCharCode(code));
const escaped = code => "\\u" + code.toString(16).padStart(4, "0");

const groups = new Map();
for (let code = 0; code <= 0xffff; ++code) {
    const canonical = canonicalize(code);
    if (groups.has(canonical))
        groups.get(canonical).push(code);
    else
        groups.set(canonical, [code]);
}

const patternsOf = code => [escaped(code), `[${escaped(code)}]`, `[${escaped(code)}-${escaped(code)}]`, `[\\d${escaped(code)}]`];

for (const [canonical, group] of groups) {
    if (group.length === 1 || group.some(isUnassigned))
        continue;
    for (const code of group) {
        for (const pattern of patternsOf(code)) {
            const regExp = new RegExp(`^${pattern}$`, "i");
            for (const other of group)
                shouldBe(regExp.test(String.fromCharCode(other)), true, `/${pattern}/i on ${escaped(other)}`);
            for (const other of [code - 1, code + 1, code ^ 0x20]) {
                if (other >= 0 && other <= 0xffff && !(other >= 0x30 && other <= 0x39) && !isUnassigned(other))
                    shouldBe(regExp.test(String.fromCharCode(other)), canonicalize(other) === canonical, `/${pattern}/i on ${escaped(other)}`);
            }
        }
        const negated = new RegExp(`^[^${escaped(code)}]$`, "i");
        for (const other of group)
            shouldBe(negated.test(String.fromCharCode(other)), false, `/[^${escaped(code)}]/i on ${escaped(other)}`);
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

console.log("done");
