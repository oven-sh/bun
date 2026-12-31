//@ skip if not $jitTests
//@ skip if $architecture != "arm64" and $architecture != "x86_64"
//@ runDefault
//@ runDefault("--useRegExpJIT=0")

// Nothing backtracks into a lookaround that has matched, so the JIT code never freed the state of the groups in it. A search
// kept that state from one start position to the next and ran out of stack. The interpreter then started over, reached its
// limit on steps, and reported that there was no match.

function shouldBe(actual, expected)
{
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${String(actual).slice(0, 80)}`);
}

// Every start position in the filler fails after its lookaround has matched. The only match starts after the filler.
// The time to match grows with the square of the filler's length, so each filler is only a quarter longer than the shortest
// one that fails without the fix.
function test(regExp, repeats, tail, offset, expected)
{
    const filler = "ab".repeat(repeats);
    const result = regExp.exec(filler + tail);
    shouldBe(JSON.stringify(result), JSON.stringify(expected));
    shouldBe(result.index, filler.length + offset);
}

test(/(?=((?:ab|c)+))\1x/, 2160, "yabx", 1, ["abx", "ab"]);
test(/(?=((?:(a)b)+))\1x/, 2000, "yabx", 1, ["abx", "ab", "a"]);
test(/(?<!y)(?=((?:\w(b)?)+))\1!/, 1440, " b!", 1, ["b!", "b", null]);
test(/(?=((?:ab|c)+))\1x/g, 2160, "yabx", 1, ["abx", "ab"]);
test(/(?=((?:ab|c)+))\1x/u, 2160, "yabx", 1, ["abx", "ab"]);
test(/(?=((?:ab|c)+))\1x/i, 2160, "yABX", 1, ["ABX", "AB"]);

// A negative lookahead fails when what is in it matches.
test(/(?!(?:(a)|(b))+y)[ab]+?z/, 960, "y bz", 2, ["bz", null, null]);

// More than one alternative, and one that is only tried at the start.
test(/(?=((?:ab|c)+))\1x|(?=((?:ba|c)+))\2z/, 1600, "ybaz", 1, ["baz", null, "ba"]);
test(/^q|(?=((?:ab|c)+))\1x/, 2160, "yabx", 1, ["abx", "ab"]);

// Three alternatives that begin with different characters: the character at the start picks the one to enter, and in the filler
// that is always the second.
test(/x(?=((?:ab|c)+))\1!|a(?=((?:ba|c)+))\2!|y(?=((?:ab|c)+))\3!/, 2160, "yab!", 0, ["yab!", null, null, "ab"]);

// 16-bit input.
test(/(?=((?:ab|c)+))\1x/, 2160, "あabx", 1, ["abx", "ab"]);

// The groups outside of the lookaround keep their state within one attempt.
test(/(?:(a)(?=((?:b|ab)+))b|(b)(?=(a)))+x/, 128, "yabx", 1, ["abx", "a", "b", null, null]);

// No match at all.
shouldBe(/(?=((?:ab|c)+))\1x/.exec("ab".repeat(2160)), null);
