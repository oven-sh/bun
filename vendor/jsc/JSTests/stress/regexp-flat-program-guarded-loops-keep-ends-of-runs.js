//@ runDefault("--useRegExpImageMode=1", "--useRegExpJIT=0")

// The flat program takes most characters of (?:(?!-->).)* as a run. A search that walks such runs again and again keeps where they end, by blocks of 16 units.
function shouldMatch(pattern, subject, expected, lastIndex = 0) {
    pattern.lastIndex = lastIndex;
    const match = pattern.exec(subject);
    const actual = match && [match.index, match.index + match[0].length];
    if (String(actual) !== String(expected))
        throw new Error(`${pattern} on ${subject.length} units from ${lastIndex}: ${actual} instead of ${expected}`);
}

// The first line has the search keep ends. In the second, the attempts at "x" enter them and the one at "y" reads them, with its begin and its end at every place of a block.
const firstLine = "x".repeat(80) + "\n";
for (let before = 0; before <= 16; ++before) {
    for (let behind = 0; behind <= 33; ++behind) {
        const lastIndex = behind % 3 * 21;
        const front = (before & 1 ? "\u0416" : "y").repeat(lastIndex) + firstLine + "x".repeat(before);
        const run = " ".repeat(behind);
        const shouldMatchRest = (pattern, rest) => shouldMatch(pattern, front + rest, [front.length, front.length + rest.length], lastIndex);
        shouldMatchRest(/(\w)(?:(?!-->).)*-->\1/g, `y${run}-${run}-->y`);
        shouldMatchRest(/(\w)(?:(?!-->).)*?-->\1/g, `y${run}\u0416${run}-->y`);
        shouldMatchRest(/(\w)(?:(?!-->).)*$(?<=y\1)/g, `y${run}yy`);
        // Two sets, whose runs end at different places.
        shouldMatchRest(/(\w)(?:(?:(?!-).)*-|(?:(?!=).)*=)\1/g, `y${run}=${run}-y`);
        shouldMatchRest(/(\w)(?:(?:(?!-).)*-|(?:(?!=).)*=)\1/g, `y${run}-${run}=y`);
        // No member, although its low byte is one.
        shouldMatch(/(\w)(?:(?!-->).)*-->\1/g, `${front}y${run}\u2028${run}-->y`, null, lastIndex);
    }
}

// If the characters of the runs counted as turns, these searches would be given up before they come to the match.
shouldMatch(/<(\w+)>(?:(?!<\/).)*<\/\1>/, ("<br>" + "lorem ipsum ".repeat(20)).repeat(1000) + "<b>x</b>", [244000, 244008]);
shouldMatch(/(?:(?!-->).)*-->/, ("x".repeat(1000) + "\n").repeat(250) + "abc-->", [250250, 250256]);
shouldMatch(/(?:(?!-->).)*-->/, "x".repeat(15000) + "\nabc-->", [15001, 15007]);

shouldMatch(/\s*(?:(?!-->).)*-->$/, " ".repeat(20000) + "-->x", null);

// Two long runs in each attempt. Walking them every time takes many minutes.
const half = "x".repeat(600000);
shouldMatch(/(?:(?!-->).)*-->/, half + "-" + half + "\nabc-->", [1200002, 1200008]);
