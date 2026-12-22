// What the parser learned of names and strings in one encoding does not answer for the same bytes in the other.
// COUNTER: JSONParseFastPaths = 45
const repeat = (letter, count) => Buffer.alloc(count, letter).toString();
const filler = repeat("x", 600);
for (const word of ["é", "é and a few", "fifteen letters é", repeat("a", 17), repeat("a", 40) + "é"]) {
  const row = { value: word, list: [word, repeat("y", 40), "z"], nested: { [word]: word, é: 1 }, filler };
  const bytes = Buffer.from(JSON.stringify([row, row, row, row]));
  const show = rows => console.log(rows.map(({ filler, ...rest }) => rest));
  for (let turn = 0; turn < 3; turn++) {
    show(JSON.parse(bytes.toString("latin1")));
    show(Bun.JSONL.parse(bytes)[0]);
    show(JSON.parse(bytes.toString("utf8")));
  }
}
