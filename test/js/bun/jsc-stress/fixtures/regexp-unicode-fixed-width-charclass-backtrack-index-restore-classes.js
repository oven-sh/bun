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

// Backtracking out of character classes after a fixed width {n} class must restore the index.
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[a\u{10000}]Z|./u.exec(emoji + emoji + np + "X"), 0, emoji, "mixed width class after fixed width {2}");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b][^c]Z|./u.exec(emoji + emoji + emoji + emoji + "X"), 0, emoji, "two inverted classes after fixed width {2}");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b]Z|\u{1F600}\u{1F600}/u.exec(emoji + emoji + emoji + "X"), 0, emoji + emoji, "inverted class after fixed width {2}, alt2 pair");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b]Z|[\u{1F600}-\u{1F64F}]{2}[^b]X/u.exec(emoji + emoji + emoji + "X"), 0, emoji + emoji + emoji + "X", "inverted class after fixed width {2}, alt2 same shape");
shouldMatchAt(/[\u{1F600}-\u{1F64F}]{2}[^b]Z|./v.exec(emoji + emoji + emoji + "X"), 0, emoji, "inverted class after fixed width {2} /v");
