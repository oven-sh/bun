// The first argument is a seed. With a second one, all that goes into the digest is printed.
let seed = +process.argv[2];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
let digest = 0;
function note(...values) {
  const text = values.map(String).join();
  if (process.argv[3]) console.log(text);
  for (let n = 0; n < text.length; n++) digest = (Math.imul(digest, 31) + text.charCodeAt(n)) | 0;
}
const report = () => console.log(digest);
/** An equal string of the heap: a new one, a slice of a long text, or one of 16 bits. */
function copyOf(text) {
  const way = below(4);
  if (way === 0) return ("€" + text).slice(1);
  if (way === 1) return (text + " ".repeat(300)).slice(0, text.length);
  return [...text].join("");
}
module.exports = { below, pick, note, report, copyOf };
