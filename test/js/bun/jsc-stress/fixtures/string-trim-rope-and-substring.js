function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function test(string, both, start, end) {
    shouldBe(string.trim(), both);
    shouldBe(string.trimStart(), start);
    shouldBe(string.trimEnd(), end);
}
noInline(test);

let base8 = "xx  hello world  yy";
let base16 = "xx　日本語  yy";

for (let i = 0; i < testLoopCount; ++i) {
    // Substrings.
    test(base8.slice(2, -2), "hello world", "hello world  ", "  hello world");
    test(base8.slice(4, -4), "hello world", "hello world", "hello world");
    test(base8.slice(2, 4), "", "", "");
    test(base8.slice(3, 5), "h", "h", " h");
    test(base16.slice(2, -2), "日本語", "日本語  ", "　日本語");

    // Ropes.
    test("  a" + i + "b  ", "a" + i + "b", "a" + i + "b  ", "  a" + i + "b");

    // Trimming the result of a trim.
    shouldBe(base8.slice(2, -2).trimStart().trimEnd(), "hello world");

    // Non-string receivers.
    shouldBe(String.prototype.trim.call(i), String(i));
    shouldBe(String.prototype.trim.call({ toString() { return base8.slice(2, -2); } }), "hello world");
}
