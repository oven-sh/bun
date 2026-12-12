// The test for the dead zone is made in front of the loop, and the turns use the value that it read.
// Nothing locks the list or collects meanwhile, which would end the burst anyway.
// Env: BUN_JSC_useJSThreads=1
function make(length) {
  const list = [];
  for (let i = 0; i < length; i++) list.push(i + 0.5);
  return list;
}

let stop = false;
let limit = 0.5;
let other = make(2);

function untilFlag(list, seen) {
  for (let i = 0; !stop; i = (i + 1) & 63) seen[i] = list[i];
}
function untilNumber(list, seen) {
  for (let i = 0; limit < 1; i = (i + 1) & 63) seen[i] = list[i];
}
function untilOtherList(list, seen) {
  for (let i = 0; other.length === 2; i = (i + 1) & 63) seen[i] = list[i];
}

const list = make(64);
const seen = new Int32Array(new SharedArrayBuffer(4 * 64));
function end(thread, change) {
  while (!Atomics.load(seen, 63));
  change();
  thread.join();
  console.log(Atomics.exchange(seen, 63, 0));
}
end(new Thread(() => untilFlag(list, seen)), () => (stop = true));
end(new Thread(() => untilNumber(list, seen)), () => (limit = 1.5));
end(new Thread(() => untilOtherList(list, seen)), () => (other = make(3)));
list.push(1.5);
