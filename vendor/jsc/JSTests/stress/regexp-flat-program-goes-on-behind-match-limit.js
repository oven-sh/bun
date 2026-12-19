//@ slow!
//@ runDefault("--useRegExpJIT=0", "--useRegExpImageMode=1")

// More steps than matchLimit. The JIT does not give such a search up, so the flat program goes on too. This guards the answer, not the speed. Fewer words do not reach the limit, so this takes seconds. One mode is enough: the bytecode takes many times as long.
const count = 10000;
const word = i => "w" + (i * 7919 + 100000).toString(36);
const words = Array.from({ length: count }, (_, i) => word(i) + " ").join("");
const match = new RegExp("\\b(\\w+)\\b[\\s\\S]*?\\b\\1\\b").exec(words + word(count - 1));
const actual = match && match.index + ":" + match[0].length + ":" + match[1];
if (actual !== "72169:15:w1b7ag1")
    throw new Error("a long search: " + actual);
