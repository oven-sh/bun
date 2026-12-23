//@ slow!
//@ runDefault
//@ runDefault("--useRegExpJIT=0")
// A search that goes back more than Yarr::matchLimit allows goes on with a table of the searches that have failed. Each of them may read a run up to the end of the subject. Where the end of the last
// run of every character set is not known, the time grows with the square of the length: minutes for each of these. Each spends the limit once, so this takes seconds.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

// A regular expression that has reached the limit begins its later searches in another place than the first. So each is used more than once.
function shouldFind(pattern, subject, expected) {
    for (let i = 0; i < 3; ++i) {
        const match = pattern.exec(subject);
        shouldBe(match && JSON.stringify([match.index, match[0].length]), expected && JSON.stringify(expected), `${pattern}, search ${i}`);
    }
}

const length = 1000000;
const run = "a".repeat(length);

// The match is found, however long the subject is.
const pattern = /^([a-z]+[a-z0-9]*)+!|(?<end>[#?])$/;
shouldFind(pattern, run + "#", [length, 1]);
shouldFind(pattern, run + "!", [0, length + 1]);
shouldFind(pattern, "a1".repeat(length / 2) + "?", [length, 1]);
shouldFind(pattern, "aあ".repeat(length / 2) + "?", [length, 1]);
shouldFind(/^(?:(?=[a-z]+)[a-z]+[a-z0-9]*[a-z_]*)+$/, run + "!", null);
// Runs that the same set reads on both sides of another character.
shouldFind(/^(?:[a-z]+;?[a-z0-9]*)+$/, (run.slice(length / 2) + ";").repeat(2) + "!", null);

// These read their lines again from every place, and find their match, as slowly as they may. The first goes back little, the second far too often.
shouldBe(/(?:[^\n]*#){1,2000}x/.exec("#" + "a".repeat(70000) + "\n#y#x")?.index, 70002, "many characters, few steps back");
shouldBe(/(?:[^\n]*#){1,2000}\n?(?:[a-z]+[a-z0-9]*)+!/.exec("#" + "a".repeat(60000) + "\n#\na!")?.index, 60002, "many characters, too many steps back");

// Surrogate pairs: sets that leave one out, a search that begins inside a pair, and runs that end in half of one.
const pairs = "\u{1F601}a".repeat(400);
for (const [pattern, lastIndex, subject, expected] of [
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+!/u, 0, pairs + "\u{1F600}" + pairs + "!", [1202, 1201]],
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+!/u, 0, pairs + "\u{1F600}" + pairs + "?", null],
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+!/uy, 1, pairs + "!", [0, 1201]],
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+!/uy, 1, pairs + "?", null],
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+(?:!|\ud83d$)/u, 0, pairs + "\ud83d", [0, 1201]],
    [/(?:[^\u{1F600}!]+[^\u{1F600}!0]*)+(?:!|\u{1F600}$)/u, 0, pairs + "\u{1F600}", [0, 1202]],
    [/(?:[\u{1F601}a]+[\u{1F601}a0]*)+(?:!|\ude00)/u, 0, pairs + "\ude00", [0, 1201]],
]) {
    pattern.lastIndex = lastIndex;
    const match = pattern.exec(subject);
    shouldBe(match && JSON.stringify([match.index, match[0].length]), expected && JSON.stringify(expected), `${pattern} from ${lastIndex}`);
}
