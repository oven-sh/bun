// Bun.JSONL gives whole lines of bytes to the parser of compiled programs, with or without characters beyond ASCII.
// COUNTER: JSONParseFastPaths = 3
const filler = Buffer.alloc(860, "some words that make the line mostly ASCII ").toString();
const lines = word => [1, 2, 3].map(id => JSON.stringify({ id, filler, text: `a\n${word}` })).join("\r\n\n");
const show = values => console.log(values.map(row => row.id + row.text));

show(Bun.JSONL.parse(Buffer.from(lines("plain") + "\n")));
show(Bun.JSONL.parse(Buffer.from("\ufeff" + lines("é日😀"))));
const { values, ...rest } = Bun.JSONL.parseChunk(Buffer.from("xx" + lines("é日😀") + " \n"), 2);
show(values);
console.log(rest);
