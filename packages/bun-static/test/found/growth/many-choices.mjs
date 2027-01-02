// default, open, parts
const text = "a".repeat(40 * process.argv.length) + "!";
const literals = [
  /(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])(?:a|\w|.|[ab]|[^x])[bc]/,
];
const made = [("(?:" + "(?:a|\\w)".repeat(10) + ")").repeat(2 * process.argv.length) + "[bc]"].map(s => new RegExp(s));
for (const pattern of [...literals, ...made]) {
  if (pattern.test(text)) console.log("a match of " + pattern);
  if (!pattern.test(text + text.replace("!", "b"))) console.log("no match of " + pattern);
}
console.log("done");
