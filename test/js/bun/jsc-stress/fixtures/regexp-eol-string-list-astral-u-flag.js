// @bun

var M = 50000;

var subj = "a".repeat(M + 2) + "\u0100";
subj.charCodeAt(0);

var pat = "^(?s:" + "a".repeat(M + 2) + "|a" + "\u{1F4A9}".repeat(M) + ")$";
var re = new RegExp(pat, "u");

// Prime the 16-bit JIT compile so the Boyer-Moore prefilter is emitted at the body re-entry label.
re.test("z".repeat(4 * M) + "\u0100");

if (re.test(subj) !== false)
    throw new Error("expected no match");
