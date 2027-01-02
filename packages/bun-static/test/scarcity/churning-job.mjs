// Lists and tables are made and freed between the slices of a look.
const batches = [];
const notes = new WeakMap();
let [turns, sum] = [0, 0];
function step() {
  const batch = { rows: [], index: {}, bytes: new Uint8Array(1 << (turns % 20)) };
  for (let n = 0; n < 500; n++) batch.rows.push((batch.index["row " + n] = { n, tags: [n, 1] }));
  notes.set(batch, { rows: batch.rows.slice() });
  if (batches.push(batch) > 6) {
    const old = batches.shift();
    for (const { n } of notes.get(old).rows) sum += old.index["row " + n].tags[1] + old.bytes[0];
  }
  if (++turns < 200) setTimeout(step, 1);
  else console.log(sum);
}
setTimeout(step, 1);
