// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function buildPrefixTables(text, offset, ch, word) {
    let charCounts = new Int32Array(text.length - offset + 1);
    let lastCharPos = new Int32Array(text.length - offset + 1);
    let wordCounts = new Int32Array(text.length - offset + 1);
    let count = 0;
    let lastPos = -1;
    let wCount = 0;
    let nextWordStart = offset;
    lastCharPos[0] = -1;
    for (let len = 1; len <= text.length - offset; ++len) {
        let pos = offset + len - 1;
        if (text[pos] === ch) {
            ++count;
            lastPos = len - 1;
        }
        charCounts[len] = count;
        lastCharPos[len] = lastPos;

        if (len >= word.length && pos - word.length + 1 >= nextWordStart && text.startsWith(word, pos - word.length + 1)) {
            ++wCount;
            nextWordStart = pos + 1;
        }
        wordCounts[len] = wCount;
    }
    return { charCounts, lastCharPos, wordCounts };
}

function checkCopyOnWriteIsolation(makeMatch, expectedLength, expectedElement) {
    let a1 = makeMatch();
    shouldBe(Array.isArray(a1), true);
    shouldBe(a1.length, expectedLength);
    shouldBe(a1[0], expectedElement);
    shouldBe(a1[expectedLength - 1], expectedElement);

    a1[0] = "y";
    let a2 = makeMatch();
    shouldBe(a2.length, expectedLength);
    shouldBe(a2[0], expectedElement);
    shouldBe(a1[0], "y");

    a2.push("x");
    let a3 = makeMatch();
    shouldBe(a3.length, expectedLength);
    shouldBe(a3[expectedLength], undefined);
    shouldBe(a2.length, expectedLength + 1);

    delete a3[0];
    let a4 = makeMatch();
    shouldBe(a4[0], expectedElement);
    shouldBe(0 in a3, false);

    a4.length = 0;
    let a5 = makeMatch();
    shouldBe(a5.length, expectedLength);
    shouldBe(a5[0], expectedElement);
}

function testText(text, offset, ch, chRegExp, word, wordRegExp) {
    let maxLen = text.length - offset;
    let { charCounts, lastCharPos, wordCounts } = buildPrefixTables(text, offset, ch, word);

    let lengths = [];
    for (let len = 1; len < maxLen; len += 19)
        lengths.push(len);
    for (let len = maxLen - 1; len >= 1; len -= 7)
        lengths.push(len);
    for (let i = 0; i < 40; ++i)
        lengths.push(((i * 7919) % (maxLen - 1)) + 1);

    // Consecutive one-character atom calls (exercises growing, shrinking, equal-count CoW reuse,
    // and zero-match shrink/regrow without another RegExp clobbering m_lastRegExp).
    for (let len of lengths) {
        let sub = text.substring(offset, offset + len);
        let matches = sub.match(chRegExp);
        let expected = charCounts[len];
        shouldBe(matches ? matches.length : 0, expected);
        if (expected > 0) {
            shouldBe(matches[0], ch);
            shouldBe(matches[expected - 1], ch);
            shouldBe(RegExp.lastMatch, ch);
            shouldBe(RegExp.leftContext, text.substring(offset, offset + lastCharPos[len]));
            shouldBe(RegExp.rightContext, text.substring(offset + lastCharPos[len] + 1, offset + len));
        }
    }

    // Explicitly shrink across a match down to 0 matches, keep shrinking at 0, then grow back.
    let firstMatchLen = -1;
    for (let len = 1; len <= maxLen; ++len) {
        if (charCounts[len] > 0) {
            firstMatchLen = len;
            break;
        }
    }
    if (firstMatchLen > 3 && firstMatchLen + 10 < maxLen) {
        let beforeZero = text.substring(offset, offset + firstMatchLen + 5).match(chRegExp);
        shouldBe(beforeZero.length, charCounts[firstMatchLen + 5]);
        let savedLeftContext = RegExp.leftContext;
        for (let len = firstMatchLen - 1; len >= 1; --len) {
            shouldBe(text.substring(offset, offset + len).match(chRegExp), null);
            shouldBe(RegExp.lastMatch, ch);
            shouldBe(RegExp.leftContext, savedLeftContext);
        }
        let regrown = text.substring(offset, offset + firstMatchLen + 5).match(chRegExp);
        shouldBe(regrown.length, charCounts[firstMatchLen + 5]);
        shouldBe(RegExp.leftContext, text.substring(offset, offset + lastCharPos[firstMatchLen + 5]));
    }

    // CoW mutation isolation on a one-character atom.
    let midLen = (maxLen / 2) | 0;
    if (charCounts[midLen] > 0) {
        checkCopyOnWriteIsolation(
            () => text.substring(offset, offset + midLen).match(chRegExp),
            charCounts[midLen],
            ch
        );
    }

    // Separate multi-character atom pass plus CoW mutation isolation.
    for (let len of lengths) {
        let matches = text.substring(offset, offset + len).match(wordRegExp);
        let expected = wordCounts[len];
        shouldBe(matches ? matches.length : 0, expected);
        if (expected > 0) {
            shouldBe(matches[0], word);
            shouldBe(matches[expected - 1], word);
        }
    }
    if (wordCounts[midLen] > 0) {
        checkCopyOnWriteIsolation(
            () => text.substring(offset, offset + midLen).match(wordRegExp),
            wordCounts[midLen],
            word
        );
    }
}

let lines8 = [];
for (let i = 0; i < 60; ++i)
    lines8.push("line" + i + " ab ".repeat(i % 5));
let text8 = "prefix0000" + lines8.join("\n") + "\n";

let lines16 = [];
for (let i = 0; i < 40; ++i)
    lines16.push("\u3042" + i + " ab ".repeat(i % 4));
let text16 = "prefix0000" + lines16.join("\u3000") + "\u3000";

let text16Newline = "prefix0000" + lines16.join("\n") + "\n";

let iterations = testLoopCount >= 10000 ? 6 : (testLoopCount >= 1000 ? 2 : 1);
for (let iteration = 0; iteration < iterations; ++iteration) {
    testText(text8, 0, "\n", /\n/g, "ab", /ab/g);
    testText(text8, 7, "\n", /\n/g, "ab", /ab/g);
    testText(text16, 0, "\u3000", /\u3000/g, "ab", /ab/g);
    testText(text16, 5, "\u3000", /\u3000/g, "ab", /ab/g);
    testText(text16Newline, 0, "\n", /\n/g, "ab", /ab/g);

    // 16-bit one-character atom against 8-bit subject string.
    shouldBe(text8.substring(0, text8.length - 1).match(/\u3000/g), null);
    shouldBe(text8.substring(0, text8.length - 10).match(/\u3000/g), null);

    // Equal match counts across two distinct base strings share a CoW butterfly without aliasing mutations.
    let baseA = "a\nb\nc\nd\n" + "x".repeat(40);
    let baseB = "p\nq\nr\ns\n" + "y".repeat(40);
    let mA = baseA.substring(0, 20).match(/\n/g);
    let mB = baseB.substring(0, 20).match(/\n/g);
    shouldBe(mA.length, 4);
    shouldBe(mB.length, 4);
    mA[0] = "z";
    shouldBe(mB[0], "\n");
    shouldBe(mA[0], "z");
}

// Verify fallback when globalObject is having a bad time.
Object.defineProperty(Array.prototype, 0, {
    set() { },
    configurable: true,
});
let badTime1 = text8.substring(0, 200).match(/\n/g);
let badTime2 = text8.substring(0, 200).match(/\n/g);
shouldBe(badTime1.length, badTime2.length);
shouldBe(badTime1[0], "\n");
badTime1[0] = "z";
shouldBe(badTime2[0], "\n");
