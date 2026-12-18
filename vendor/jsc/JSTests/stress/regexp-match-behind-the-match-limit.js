//@ runDefault
// A match that takes the JIT more steps than Yarr::matchLimit is made again with a table of the searches that have failed, which decides it in time linear in the length of the subject.
// One pattern spends the limit here, and once: from then on it goes to the table at once. The table itself is tested by regexp-table-of-failed-searches.js.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected} but got ${actual}`);
}

const pattern = /^(?:(?:x)+)+y|(?<n>c|)z$/;
const run = "x".repeat(40);
const exec = subject => {
    const match = pattern.exec(subject);
    return match && JSON.stringify([match.index, ...match]);
};
shouldBe(exec(run + "cz"), '[40,"cz","c"]', "the second alternative");
shouldBe((run + "cz").search(pattern), 40, "search");
shouldBe(pattern.test(run + "c"), false, "no match");
shouldBe(exec(run + "z"), '[40,"z",""]', "an empty group");
shouldBe(exec(run + "y"), `[0,"${run}y",null]`, "the first alternative");
shouldBe(exec("x".repeat(5000) + "cz"), '[5000,"cz","c"]', "a longer subject");
shouldBe(exec(run + "あcz"), '[41,"cz","c"]', "a 16-bit subject");
