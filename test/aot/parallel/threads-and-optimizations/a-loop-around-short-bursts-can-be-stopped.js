// Bursts that are too short to pause, in a loop without end: a collection, a writer of the list and a flag all get through.
// Env: BUN_JSC_useJSThreads=1
// COUNTER: operationAOTPauseBurst >= 1
const state = { stops: false, factor: 1, rounds: 0 };
const list = [];

function flagOutside() {
  let sum = 0;
  for (; !state.stops; state.rounds++) for (let j = 0; j < list.length; j++) sum = (sum + list[j]) | 0;
  return sum;
}
function flagInside() {
  for (let sum = 0; ; state.rounds++) {
    for (let j = 0; j < list.length; j++) {
      if (state.stops) return sum;
      sum = (sum + list[j]) | 0;
    }
  }
}
function flagAsOperand() {
  for (; ; state.rounds++) {
    let sum = 0;
    for (let j = 0; j < list.length; j++) sum = (sum + list[j] * state.factor) | 0;
    if (!sum) return sum;
  }
}

for (const length of [5000, 2040, 16]) {
  while (list.length < length) list.push(1);
  while (list.length > length) list.pop();
  for (const spin of [flagOutside, flagInside, flagAsOperand]) {
    state.stops = false;
    state.factor = 1;
    state.rounds = 0;
    const thread = new Thread(spin);
    while (state.rounds < 10);
    for (let n = 0; n < 3; n++) Bun.gc(true);
    list.push(1);
    state.stops = true;
    state.factor = 0;
    console.log(length, spin.name, typeof thread.join());
  }
}
