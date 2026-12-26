// default, parts
// What a few survivors leave of their spans is needed for cells of the next size.
const letters = Buffer.alloc(8000, "abc");
const kept = [];
function wave(size) {
  const texts = [];
  for (let n = 0; n < 12e8 / size; n++) texts.push(letters.toString("latin1", 0, size));
  for (let n = 0; n < texts.length; n += 15) kept.push(texts[n]);
  texts.fill("");
}
for (let size = 2100 * process.argv.length; size < 5700; size += 512) wave(size);
console.log(kept.every(text => text === letters.toString("latin1", 0, text.length)) ? "done" : "differs");
