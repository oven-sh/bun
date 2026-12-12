// The read in front of a loop that asks whether a variable is initialized also serves its turns, which still see a write.
// Env: BUN_JSC_useJSThreads=1
function start(body) {
  return new Thread(() => body());
}

const list = Array.from({ length: 64 }, () => 0);
let late = 0;
for (let round = 0; round < 2; round++) {
  late = 0;
  list[1] = 0;
  const thread = start(() => {
    for (let i = 0; ; i = (i + 1) & 63) {
      if (late > 0) return;
      list[i] += 1;
    }
  });
  while (list[1] < 1000);
  late = 1;
  thread.join();
  console.log(round);
}
