//@ runDefault
//@ runDefault("--useRegExpJIT=0")
//@ runDefault("--validateRegExpFlatProgram=1")

// The JIT runs out of stack here, and what is run in its place has to find the match.

function shouldBe(actual, expected)
{
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`expected ${JSON.stringify(expected).slice(0, 80)} but got ${String(JSON.stringify(actual)).slice(0, 80)}`);
}

const text = "ab".repeat(1200);
shouldBe(/(?:(?=((?:[ab]{2})+))(a)|b)+!/.exec(text + "ab!"), [text + "ab!", null, null]);
shouldBe(/(?:(?=((?:[ab]{2})+))(a)|b)+!/.test(text + "ab!"), true);

const sticky = /(?:(?=((?:\w(b)?){2,}))(a)|b)+!/y;
sticky.lastIndex = 1;
shouldBe(sticky.exec(text + "ab!"), [text.slice(1) + "ab!", null, null, null]);

for (let i = 0; i < 200; ++i)
    shouldBe(/(?:(?=((?:[ab]{2})+))(a)|b)+!/.test("abab!"), true);

// No flat program takes these: two groups have one name.
shouldBe(/(?=((?:(?<n>a)|(?<n>b))+))\1!/.exec("ab".repeat(2000) + "yab!"), ["ab!", "ab", null, "b"]);
shouldBe(/(?=((?:(?<n>a)|(?<n>b)){1,}))(?:\1!|y)/iu.exec("ba".repeat(1200) + "cab!"), ["ab!", "ab", null, "b"]);
