// A string that is used as a key takes the characters of an equal key. Their width may differ from that of its slices and sums.
function sumsOf(round, length) {
  const narrow = Buffer.alloc(length, `${round};\xe9`, "latin1").toString("latin1");
  const wide = Buffer.from(narrow, "utf16le").toString("utf16le");
  const [key, text] = round & 1 ? [wide, narrow] : [narrow, wide];
  const counts = { [key]: 0 };
  const slice = text.slice(1);
  const pieces = [slice, text, text + "!", slice + text, slice + "\u3042", slice + "x".repeat(length)];
  return step => {
    if (step === (round & 2 ? 15 : 0)) counts[text]++;
    return (pieces[step % pieces.length] += step);
  };
}
// The comment leaves the text to the engine.
const sumsOfEngine = require("node:vm").runInThisContext(`/* bun:jsc */ (${sumsOf})`);

const neighbors = [];
for (let round = 0; round < +process.argv[2]; round++) {
  const next = sumsOfEngine(round, 15_000 + ((round * 379) % 25_000));
  const sums = Array.from({ length: 30 }, (_, step) => next(step));
  neighbors[round % 50] = "".padEnd(3000 + ((round * 1319) % 60_000), round);
  console.log(Bun.hash(sums.join()), Bun.hash(neighbors.join()));
}
