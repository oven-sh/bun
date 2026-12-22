// @bun
function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(message + ": expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}

function shouldThrow(func, errorType, message) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(message + ": expected " + errorType.name + " but got " + error);
}

function makePattern(head, middle, tail) {
    return head + middle + tail;
}
noInline(makePattern);

function create(pattern, flags) {
    return new RegExp(pattern, flags);
}
noInline(create);

class SubRegExp extends RegExp { }

for (let i = 0; i < testLoopCount; ++i) {
    const digits = "\\d{" + (i % 3 + 1) + "}";
    const pattern = makePattern("^(?:x|", digits, ")$");
    const regExp = create(pattern, i & 1 ? "i" : undefined);
    shouldBe(regExp.source, "^(?:x|" + digits + ")$", "source");
    shouldBe(regExp.flags, i & 1 ? "i" : "", "flags");
    shouldBe(regExp.lastIndex, 0, "lastIndex");
    shouldBe(regExp.test("1".repeat(i % 3 + 1)), true, "test digits");
    shouldBe(regExp.test("X"), !!(i & 1), "test case-insensitive x");
    shouldBe(regExp === create(pattern, i & 1 ? "i" : undefined), false, "fresh object");
    shouldBe(pattern, "^(?:x|" + digits + ")$", "the pattern string is still usable");

    const wide = create(makePattern("\u3042", digits, "\u3044"), "g");
    shouldBe(wide.global, true, "16-bit global");
    shouldBe(wide.exec("x\u3042" + "7".repeat(i % 3 + 1) + "\u3044")?.index, 1, "16-bit exec");

    const sub = new SubRegExp(makePattern("a", "b", "c"));
    shouldBe(sub instanceof SubRegExp, true, "subclass");
    shouldBe(sub.test("xabcx"), true, "subclass test");
}

shouldThrow(() => create(makePattern("a", "(", "b")), SyntaxError, "invalid pattern");
shouldThrow(() => create(makePattern("a", "b", "c"), "gg"), SyntaxError, "duplicate flag");
shouldThrow(() => create(makePattern("a", "b", "c"), "q"), SyntaxError, "unknown flag");

// The flags argument is converted once even when the RegExp comes from the cache.
let toStringCalls = 0;
const flagsObject = { toString() { ++toStringCalls; return "m"; } };
for (let i = 0; i < 100; ++i)
    shouldBe(create(makePattern("^a", "b", "$"), flagsObject).multiline, true, "flags object");
shouldBe(toStringCalls, 100, "flags toString calls");

// Converting the flags may resolve the pattern rope.
for (let i = 0; i < 100; ++i) {
    const pattern = makePattern("q", "r" + (i % 2), "s");
    const resolvingFlags = { toString() { pattern.charCodeAt(0); return "g"; } };
    const regExp = create(pattern, resolvingFlags);
    shouldBe(regExp.source, "qr" + (i % 2) + "s", "source after resolving flags");
    shouldBe(regExp.global, true, "global after resolving flags");
    shouldBe(pattern, "qr" + (i % 2) + "s", "pattern after resolving flags");
}

function slicePattern(base) {
    return base.slice(2, -2);
}
noInline(slicePattern);

for (let i = 0; i < testLoopCount; ++i) {
    const digits = "\\d{" + (i % 3 + 1) + "}";
    const base = "--^(?:x|" + digits + ")$--";
    const pattern = slicePattern(base);
    shouldBe(isRope(pattern), true, "substring is a rope");
    const regExp = create(pattern, "i");
    shouldBe(regExp.source, "^(?:x|" + digits + ")$", "substring source");
    shouldBe(regExp.flags, "i", "substring flags");
    shouldBe(regExp.test("1".repeat(i % 3 + 1)), true, "substring test digits");
    shouldBe(regExp.test("X"), true, "substring test case-insensitive x");
    shouldBe(regExp.test("1".repeat(i % 3 + 2)), false, "substring test too many digits");
    shouldBe(pattern, "^(?:x|" + digits + ")$", "the substring pattern is still usable");
    shouldBe(base, "--^(?:x|" + digits + ")$--", "the substring base is unchanged");

    const wide = create(slicePattern("\u3042-" + "[" + digits + "]" + "-\u3044"), "g");
    shouldBe(wide.global, true, "16-bit substring global");
    shouldBe(wide.source, "[" + digits + "]", "16-bit substring source");

    const wideBase = "\u3042\u3044\u3042" + digits + "\u3044\u3042\u3044";
    const widePattern = slicePattern(wideBase);
    shouldBe(create(widePattern).exec("x" + widePattern.slice(0, 1) + "5".repeat(i % 3 + 1) + "\u3044")?.index, 1, "16-bit substring exec");
}

// A substring longer than the on-stack limit for ropes.
const longBody = "a".repeat(3000);
for (let i = 0; i < 100; ++i) {
    const base = "--" + longBody + "b" + (i % 3) + "--";
    const pattern = slicePattern(base);
    shouldBe(pattern.length, 3002, "long substring length");
    const regExp = create(pattern);
    shouldBe(regExp.source.length, 3002, "long substring source");
    shouldBe(regExp.test(longBody + "b" + (i % 3)), true, "long substring test");
    shouldBe(regExp.test(longBody + "b" + ((i + 1) % 3)), false, "long substring test other suffix");
}

// Converting the flags may resolve the substring pattern.
for (let i = 0; i < 100; ++i) {
    const pattern = slicePattern("--qr" + (i % 2) + "s--");
    const resolvingFlags = { toString() { const object = { }; object[pattern] = 1; return "g"; } };
    const regExp = create(pattern, resolvingFlags);
    shouldBe(regExp.source, "qr" + (i % 2) + "s", "substring source after resolving flags");
    shouldBe(regExp.global, true, "substring global after resolving flags");
    shouldBe(pattern, "qr" + (i % 2) + "s", "substring pattern after resolving flags");
}

shouldThrow(() => create(slicePattern("--a(b--")), SyntaxError, "invalid substring pattern");
shouldThrow(() => create(slicePattern("--abc--"), "gg"), SyntaxError, "substring duplicate flag");

// A cached RegExp can become invalid during compilation (e.g., OffsetTooLarge).
// Both concatenation ropes and substring ropes must throw SyntaxError on cache hit.
{
    const head = "(?:a{2147483648}|)";
    const tail = "a{2147483648}|bc";
    shouldThrow(() => create(head + tail).test("x"), SyntaxError, "trigger compilation error");

    const rope = makePattern(head, "", tail);
    shouldBe(isRope(rope), true, "invalidated cached pattern concatenation rope");
    shouldThrow(() => create(rope), SyntaxError, "concatenation rope first call on invalidated cached RegExp");
    shouldThrow(() => create(rope), SyntaxError, "concatenation rope second call on invalidated cached RegExp");
    shouldBe(rope, head + tail, "concatenation rope value unchanged");

    const sub = slicePattern("--" + head + tail + "--");
    shouldBe(isRope(sub), true, "invalidated cached pattern substring rope");
    shouldThrow(() => create(sub), SyntaxError, "substring rope first call on invalidated cached RegExp");
    shouldThrow(() => create(sub), SyntaxError, "substring rope second call on invalidated cached RegExp");
    shouldBe(sub, head + tail, "substring rope value unchanged");

    shouldThrow(() => create(head + tail, "i").test("x"), SyntaxError, "trigger compilation error with flags");
    const flaggedRope = makePattern(head, "", tail);
    shouldBe(isRope(flaggedRope), true, "flagged invalidated cached pattern rope");
    shouldThrow(() => create(flaggedRope, "i"), SyntaxError, "flagged rope on invalidated cached RegExp");
    const flaggedSub = slicePattern("--" + head + tail + "--");
    shouldBe(isRope(flaggedSub), true, "flagged invalidated cached pattern substring rope");
    shouldThrow(() => create(flaggedSub, "i"), SyntaxError, "flagged substring rope on invalidated cached RegExp");
}
