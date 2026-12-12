// A long slice that is looked up again and again is not hashed each time, in a program with threads too.
// Env: BUN_JSC_useJSThreads=1
// Sizes: 1000 4000 16000
// Passes: 2000
// Grows: linear
function tally(length, turns) {
  let text = "";
  for (let i = 0; text.length < length + 8; i++) text += i.toString(36);
  const counts = new Map();
  const keys = [];
  for (let i = 0; i < 8; i++) {
    counts.set(text.slice(i, i + length), 0);
    keys.push(text.slice(i, i + length));
  }
  for (let i = 0; i < turns; i++) {
    const key = keys[i & 7];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts.get(keys[0]);
}
const size = Number(process.env.SIZE ?? 100);
console.log(tally(size, size * Number(process.env.PASSES ?? 1)), new Thread(() => 1).join());
