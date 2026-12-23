// The parser of compiled programs keeps its copy of a text, so it does not take a line of over 1 MB.
// COUNTER: JSONParseFastPaths = 1
const longest = 1024 * 1024 - 64;
for (const length of [longest, longest + 1])
  console.log(Bun.JSONL.parse(Buffer.from(`"${Buffer.alloc(length - 3, "a")}"\n`))[0].length);
