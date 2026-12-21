const log = Bun.file("storage.log").writer();
let total = 0;
for (let n = 0; n < 300; n++) {
  const [name, format] = [
    ["yaml", Bun.YAML],
    ["toml", Bun.TOML],
    ["json5", Bun.JSON5],
  ][n % 3];
  const record = { name: `record ${n}`, size: n / 2, tags: ["a", "é"], parts: [{ isUsed: true }, { [name]: n }] };
  const [text, path] = [format.stringify(record, null, 2), `records/${n % 5}/${n % 30}.${name}`];
  total += await Bun.write(n % 2 ? path : Bun.file(path), n % 4 ? text : Buffer.from(text));
  total += format.parse(await Bun.file(path).text()).size + Bun.JSONC.parse(JSON.stringify(record)).size;
  for (const line of text.split("\n")) log.write(n % 8 ? `${line}\n` : Buffer.from(line));
  const lines = `${JSON.stringify(record)}\n`.repeat(5).slice(0, -(n % 4) || undefined);
  total += Bun.JSONL.parseChunk(n % 3 ? lines : Buffer.from(lines)).read + Bun.JSONL.parse(lines).length;
  if (n % 10) continue;
  await log.flush();
  await Bun.write("copy", [Bun.file(path), new Response(text), new Blob([text]).stream()][n % 3]);
  const glob = new Bun.Glob(`**/*.${name}`);
  for await (const found of glob.scan({ cwd: "records" })) total += glob.match(found);
  total += [...glob.scanSync("records")].length;
}
await log.end();
console.log(total > 0);
