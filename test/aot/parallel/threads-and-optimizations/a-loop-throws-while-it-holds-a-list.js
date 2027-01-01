// The list is let go of, so another thread can move its elements.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
class Body {
  constructor(x) {
    this.x = x;
    this.pull = 0.5;
  }
}
const bodies = Array.from({ length: 100 }, (_, i) => new Body(i + 0.5));
const numbers = Array.from({ length: 100 }, (_, i) => i + 0.5);

function attract(i) {
  const a = bodies[i];
  for (const b of bodies) {
    if (b.x > 50) a.pull += b.x - a.x;
  }
  return a.pull;
}
function scale(limit) {
  let total = 0;
  for (let i = 0; i < numbers.length; i++) total += numbers[i] > limit ? factor : numbers[i];
  return total;
}

function report(thread) {
  try {
    console.log(thread.join());
  } catch (error) {
    console.log(error.name);
  }
}
for (const i of [3, 200]) report(new Thread(() => attract(i)));
console.log(bodies.unshift(new Body(0.5)));
for (const limit of [200, 50]) report(new Thread(() => scale(limit)));
console.log(numbers.unshift(0.5));
let factor = 1.5;
console.log(scale(50));
