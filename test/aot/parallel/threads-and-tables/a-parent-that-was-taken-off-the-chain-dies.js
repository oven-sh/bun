// A thread has cached where a value lies in a parent, which another thread replaces and lets the collector take.
// Env: BUN_JSC_useJSThreads=1
const parentOf = round => JSON.parse(`{"held":{"round":${round}}}`);
const middle = Object.create(parentOf(0));
const object = Object.create(middle);
const control = { stop: false, seen: 0 };

const reader = new Thread(() => {
  let latest = 0;
  while (!control.stop) {
    const garbage = new Array(50).fill("wrong");
    const { round } = object.held;
    if (!(round >= latest) || garbage.length !== 50) throw new Error(`${round} after ${latest}`);
    control.seen = latest = round;
  }
  return latest;
});
for (let round = 1; round <= 30; round++) {
  Object.setPrototypeOf(middle, parentOf(round));
  Bun.gc(round % 10 === 0);
  while (control.seen !== round);
}
control.stop = true;
console.log(reader.join());
