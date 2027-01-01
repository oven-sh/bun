// @bun
function fail(actual, msg) {
    throw new Error(`FAIL: ${msg}: got ${actual && JSON.stringify(actual[0])} at ${actual && actual.index}`);
}

function shouldMatchAt(actual, expectedIndex, expected, msg) {
    if (actual === null || actual.index !== expectedIndex || actual[0] !== expected)
        fail(actual, msg);
}

let np = "\u{10000}";
let emoji = "\u{1F600}";

// Backtracking out of a character class after a fixed width {n} class must restore the index in a lookbehind.
let lookbehind = /(?<=\u{10000}\u{10000})(?<!q[^\u{10000}][\u{10000}-\u{10001}]{2})x?|[a-c\u{10000}-\u{10001}]/yu;
lookbehind.lastIndex = 7;
shouldMatchAt(lookbehind.exec("a\u{10001}\u{10000}\u{10000}zzzz"), 7, "", "negative lookbehind");

// Terms that already restored the index, and the matching path, must keep working.
shouldMatchAt(/[a\u{10000}]{2}[^b]Z|./u.exec(np + np + np + "X"), 0, np, "inverted class after mixed width {2}");
shouldMatchAt(/[\u{1F600}-\u{1F64F}][^b]Z|./u.exec(emoji + emoji + emoji + "X"), 0, emoji, "inverted class after fixed width count 1");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b]Z/u.exec(emoji + emoji + emoji + "Z"), 0, emoji + emoji + emoji + "Z", "inverted class after fixed width {2}, matching");
shouldMatchAt(/[\u{10000}-\u{10001}]{2}[a\u{10000}]Z/u.exec(np + np + "aZ"), 0, np + np + "aZ", "mixed width class after fixed width {2}, matching");
