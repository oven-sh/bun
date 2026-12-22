// Lines become records, over several batches and with collections between them. One string outgrows the room that is kept for decoding.
// Env: BUN_JSC_slowPathAllocsBetweenGCs=5
// COUNTER: ObjectsParsedIntoRecords >= 1000
interface Row {
  id: number;
  session: string;
  text: string;
}
const long = Buffer.alloc(100_000, "some words and then a line break\n").toString();
const lines: string[] = [];
for (let id = 0; id < 1000; id++) {
  const row: Row = { id, session: `a session with a long name ${id >> 3}`, text: `é\t${id === 500 ? long : id}` };
  lines.push(JSON.stringify(row));
}
const first = JSON.parse(lines[0]) as Row;
const rows = Bun.JSONL.parse(Buffer.from(lines.join("\n"))) as Row[];
let sum = first.id;
for (const row of rows) sum += row.id + row.session.length + row.text.length;
console.log(sum, rows.map(row => JSON.stringify(row)).join() === lines.join());
