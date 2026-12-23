// After many names that it cannot cache, the parser of compiled programs leaves lines to the generic one for a while.
// COUNTER: JSONParseFastPaths = 4
const parse = text => console.log(Bun.hash(JSON.stringify(Bun.JSONL.parse(Buffer.from(text)))));
parse(Buffer.alloc(8 * 700, '{"0":1}\n').toString());
parse("[1]\n");
parse(`"${Buffer.alloc(900_000, "a")}"\n`);

// However many names there were, 7 MB make up for them.
parse(`{${Buffer.alloc(6 * 50_000, '"0":1,')}"0":1}\n`);
for (let turn = 0; turn < 8; turn++) parse(`"${Buffer.alloc(1_000_000, "a")}"\n`);
