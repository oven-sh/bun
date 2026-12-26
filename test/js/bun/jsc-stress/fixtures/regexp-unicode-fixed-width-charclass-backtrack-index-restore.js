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

// Backtracking out of a character class after a fixed width {n} class must restore the index.
shouldMatchAt(/[a-c]{2}[^b]Z|./u.exec("ab" + emoji + "X"), 0, "a", "inverted class after BMP fixed width {2}");
shouldMatchAt(/[\u{10000}\u{1F600}]{2}[^b]Z|./u.exec(np + emoji + emoji + "X"), 0, np, "inverted class after non-BMP fixed width {2} without a shared lead");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b]Z|./u.exec(emoji + emoji + emoji + "X"), 0, emoji, "inverted class after fixed width {2}");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{3}[^b]Z|./u.exec(emoji + emoji + emoji + emoji + "X"), 0, emoji, "inverted class after fixed width {3}");
shouldMatchAt(/[\u{10000}-\u{10001}]{2}[^q]Z|[\u{10000}-\u{10001}]/u.exec(np + np + np + "X"), 0, np, "inverted class after non-BMP-only fixed width {2}");
