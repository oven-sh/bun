// A pattern that could go on for ever gives up, and one that only takes long does not.
const cases = [
  [/^(a+)+$/, "a".repeat(45) + "b"],
  [/^(?:,a*a*)*$/, ",aa".repeat(40) + "!"],
  [/^(?:(a+)+b|a+c)/, "a".repeat(20) + "c"],
  [/^(a?){35}a{35}$/, "a".repeat(35)],
  [/^(?:a?){40}a{40}b/, "a".repeat(43)],
];
for (const [pattern, text] of cases) console.log(String(pattern), pattern.test(text));
console.log("ab,".repeat(50000).replace(/(?:a|ab)+,/g, "x").length);
