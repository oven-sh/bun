// With little memory, the engine gets the buffer itself. The versions that it makes and the program keeps must all be in the room of that.
const kept = [];
// The comment leaves the text to the engine.
const makeVersions = require("node:vm").runInThisContext(
  "/* bun:jsc */ (text, keep) => { for (let n = 0; n < 2000; n++) keep((text += 'x')); }",
);

let text = "";
while (text.length < 12e6) (text += "a".repeat(10_000)).indexOf("#", text.length - 4);
makeVersions(text, version => kept.push(version));
console.log(kept.at(-1).length, process.resourceUsage().maxRSS < 150_000);
