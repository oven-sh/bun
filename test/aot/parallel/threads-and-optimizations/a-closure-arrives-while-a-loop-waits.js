// The scope of a function that runs once lies among the variables. It is filled after the loop that calls its closure has begun.
// Env: BUN_JSC_useJSThreads=1
const box = { read: null, turns: 0 };

const thread = new Thread(() => {
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    let read;
    while (!(read = box.read)) box.turns++;
    sum += read();
  }
  return sum;
});
while (!box.turns);

function make() {
  let total = 0;
  const read = () => total;
  for (let i = 0; i < 10; i++) total = (total + i) | 0;
  return read;
}
const made = make();
box.read = made;
console.log(thread.join());
