// A long sum of strings is first read when the heap only has gaps. Each case runs in a process of its own.
const MB = 2 ** 20;
const name = process.argv[2];
let text = "[" + Buffer.alloc((name === "fitting" ? 12 : 24) * MB, " ") + "7";
// One that has been read before would get room to grow.
if (name === "fitting" && /x/.test(text)) throw new Error("found");
text += " ".repeat(5000) + "]";
const ballast = [];
function fill(size) {
  try {
    while (ballast.length < 256) ballast.push(new Uint8Array(size));
  } catch {}
}
fill(16 * MB);
for (let i = 20; i < 40; i += 2) ballast[i] = new Uint8Array(1);
fill(1000 * MB);
function isRight() {
  if (name === "matches") return [...text.matchAll(/7/g)].length === 1;
  if (name === "escape") return RegExp.escape(text).endsWith("]");
  return (name === "revive" ? JSON.parse(text, (_, x) => x) : JSON.parse(text))[0] === 7;
}
try {
  if (!isRight()) console.log("wrong");
} catch (error) {
  if (!(error instanceof RangeError) || name === "fitting") throw error;
}
ballast.length = 0;
console.log(isRight() ? "done" : "wrong");
