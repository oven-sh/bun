// Runs longer than the room for decoding stay inside it. Two values on one line, and a value that a batch leaves open, are not lines.
// COUNTER: JSONParseFastPaths = 2
const repeat = (text, count) => Buffer.alloc(count * Buffer.byteLength(text), text).toString();
function show(text) {
  const { values, read, done, error } = Bun.JSONL.parseChunk(Buffer.from(text));
  console.log(values.length, read, done, error?.name, Bun.hash(JSON.stringify(values)));
}

show(`["${repeat("日", 2000)}","${repeat("a", 100_000)}"]\n`);
show(`["${repeat("\\n", 100_000)}"]\n`);
show(`{"a":1} {"b":2}\n`);
show(`["${repeat("a", 20_000)}",\n{"b":2}\n`);
