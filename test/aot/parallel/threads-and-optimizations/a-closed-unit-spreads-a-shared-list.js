// A closed unit is what the compiler falls back on for shared accesses. Its spread sees no fill() half done either.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ForceWalkMode:Closed
const list = new Array(64).fill(0);
let fills = 0;
let stop = false;
const writer = new Thread(() => {
  while (!stop) list.fill(fills++);
});

let torn = 0;
for (let i = 0; i < 5000 || fills < 5000; i++) {
  const copy = [...list];
  if (copy[0] !== copy[63]) torn++;
}
stop = true;
writer.join();
console.log(torn);
