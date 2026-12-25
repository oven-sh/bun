// Most of its memory is behind a weak map or in the engine. That of the few blocks that always die shows whether it has collected.
const [kind, dropped] = process.argv.slice(2);
const [entries, spare] = [[], []];
let notes;
function block() {
  const made = { bytes: new Uint8Array(1 << 20).fill(1), self: null };
  return (made.self = made);
}
function step() {
  notes ??= new WeakMap();
  if (spare.length < 50) spare.push({ made: block() });
  const entry = { key: { n: entries.length }, blob: kind === "blobs" ? new Blob([spare[0].made.bytes]) : null };
  if (kind === "weak") notes.set(entry.key, block());
  if (entries.push(entry) < 280) return void setTimeout(step, 1);
  setTimeout(() => console.log(notes.get(entries[9].key).self.bytes[9], entries[9].blob.size), 1e6);
  Bun.gc(true);
  let sum = 0;
  for (const entry of spare) ((sum += entry.made.self.bytes[9]), (entry.made = null));
  if (dropped === "entries") for (const entry of entries) entry.key = entry.blob = null;
  if (dropped === "map") notes = new WeakMap();
  console.log(sum);
  // Too much for a program that mostly waits.
  setInterval(() => {
    for (const end = Date.now() + (dropped ? 40 : 150); Date.now() < end;);
  }, 200);
}
setTimeout(step, 1);
