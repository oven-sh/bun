//@ runDefault("--validateRegExpFlatProgram=1")
//@ runDefault("--validateRegExpFlatProgram=1", "--useRegExpJIT=0")

function shouldBe(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`bad value: ${JSON.stringify(actual)}, expected: ${JSON.stringify(expected)}`);
}

const globstar = String.raw`(?:(?:(?!(?:^|\/)\.).)*?)`;
const glob = new RegExp(String.raw`^(?:(?:^|\/|${globstar}\/)(?!\.)(?=.)[^/]*?\.(js|ts))$`);
shouldBe(glob.exec("src/lib/file.ts")?.[1], "ts");
shouldBe(glob.exec("src/lib/.file.ts"), null);
shouldBe(glob.exec("src/.lib/file.ts"), null);
shouldBe(glob.exec(".src/lib/file.ts"), null);
shouldBe(glob.exec("s.rc/l.ib/file.js")?.[1], "js");
shouldBe(glob.exec("src/Ж/Ж.js")?.[1], "js");
shouldBe(glob.exec("src\n/file.js"), null);
shouldBe(new RegExp(`^${globstar}$`).test("a/b/c.d"), true);
shouldBe(new RegExp(`^${globstar}$`).test("a/b/.c"), false);

shouldBe(/\/\*(?:(?!\*\/).)*\*\//.exec("a /* b * c **/ d */")?.[0], "/* b * c **/");
shouldBe(/<(?:(?!foo|bar).)*>/.exec("<a f b> <c foo>")?.[0], "<a f b>");
shouldBe(/<(?:(?!foo|bar).)*/.exec("<a f b> <c foo>")?.[0], "<a f b> <c ");
shouldBe(/(?:(?!aa).)*a/.exec("bbaaa")?.[0], "bba");
shouldBe(/x(?:(?!b)[a-d])*?c/.exec("xadac")?.[0], "xadac");
shouldBe(/x(?:(?!b)[a-d])*?c/.exec("xabac"), null);
shouldBe(/x(?:(?!B)(?!q)[a-d])*c/i.exec("xAdCd")?.[0], "xAdC");
shouldBe(/^(?:(?!\d).)+$/.test("abcЖ"), true);
shouldBe(/^(?:(?!\d).)+$/.test("ab1Ж"), false);
shouldBe(/(?:(?!a)\W)*$/.exec("b a!Ж?")?.[0], "!Ж?");
shouldBe(/(?:(?!(a)|b).)*\1/.exec("ccab")?.[0], "cc");

const line = "x".repeat(40) + "\n";
shouldBe(/^(?:(?!ab)[^\n])*\Sz/.exec(line + "y".repeat(100)), null);
shouldBe(/^(?:(?!ab)[^\n])*\Sz/.exec("xxxz\n")?.[0], "xxxz");
shouldBe(/^(?:(?!ab)[^\n])*?\Sz/.exec("xxzxz\n")?.[0], "xxz");
shouldBe(/^(?:(?!ab)[^\n])*\Sz/.exec("xxabz"), null);
shouldBe(/(?:(?!ab)[^\n])*\S\d|y{3}/.exec(line + "yyy")?.[0], "yyy");

const pieces = ["a", "b", ".", "/", "Ж", "\n", "A"];
const lookaheads = ["(?!a)", "(?!ab)", String.raw`(?!(?:^|\/)\.)`, String.raw`(?!\/|b)`, "(?!Ж)", "(?!a*b)", "(?!$)", String.raw`(?!\ba)`, "(?!a)(?!b)"];
const atoms = [".", "[^/]", "[ab.]", String.raw`\w`, "a"];
let seed = 1;
function random(n) {
    seed = Math.imul(seed, 1103515245) + 12345 | 0;
    return (seed >>> 16) % n;
}
for (let i = 0; i < 600; ++i) {
    const loop = `(?:${lookaheads[random(lookaheads.length)]}${atoms[random(atoms.length)]})${["*", "*?", "+", "+?"][random(4)]}`;
    const source = ["", "^", "b", "(a|"][random(4)] + loop + ["", "$", "a", "/", "b)", ".*", loop][random(7)];
    let pattern;
    try {
        pattern = new RegExp(source, ["", "i", "g", "y"][random(4)]);
    } catch {
        continue;
    }
    for (let j = 0; j < 3; ++j) {
        let text = "";
        for (let k = random(12); k--;)
            text += pieces[random(pieces.length)];
        pattern.exec(text);
    }
}
