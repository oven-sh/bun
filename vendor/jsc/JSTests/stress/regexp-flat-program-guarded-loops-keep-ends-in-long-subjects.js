//@ runDefault("--useRegExpImageMode=1", "--useRegExpJIT=0")

// With 128 loops and this many units, the ends of runs do not fit by blocks of 16 units. They are kept by blocks of 64.
function shouldMatch(pattern, subject, expected, lastIndex = 0) {
    pattern.lastIndex = lastIndex;
    const match = pattern.exec(subject);
    const actual = match && [match.index, match.index + match[0].length];
    if (String(actual) !== String(expected))
        throw new Error(`${subject.length} units from ${lastIndex}: ${actual} instead of ${expected}`);
}

const loop = "(?:(?!-->).)*-->";
const manyLoops = `< *(?:${Array.from({ length: 128 }, (_, i) => loop + i).join("|")})`;

// A line of "x" has the search keep ends. In the next, the attempts at "x" enter them and the one at "y" reads them, with its begin and its end at every place of a block.
const searches = [];
let subject = "";
for (let i = 0; i < 128; ++i) {
    const lastIndex = subject.length;
    subject += "x".repeat(80) + "\nx";
    subject += "x".repeat((i - subject.length) & 63);
    const begin = subject.length;
    subject += `y${" ".repeat(2 * i)}-->y`;
    searches.push([lastIndex, [begin, subject.length]]);
}
subject += "\n".repeat(2700000);
const withReference = new RegExp(`(\\w)${loop}\\1|${manyLoops}`, "g");
for (const [lastIndex, expected] of searches)
    shouldMatch(withReference, subject, expected, lastIndex);

// The many loops keep their ends first, far into the subject. If that leaves no room for the last one, walking its run every time takes many minutes.
const front = "a".repeat(1200000) + "<" + " ".repeat(500) + "\n" + "x".repeat(1500000) + "\n";
shouldMatch(new RegExp(`${manyLoops}|x${loop}`), front + "x-->", [front.length, front.length + 4]);
