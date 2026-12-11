// Another thread turns the storage of a list from integers to doubles while its elements become arguments.
// Env: BUN_JSC_useJSThreads=1
const length = 500;
const integers = [];
for (let i = 0; i < length; i++) integers.push(7);
let list = integers.slice();
let stop = false;
let calls = 0;

const endsWithSeven = (...rest) => rest[length - 1] === 7;
const endsWith = (first, ...rest) => rest[length - 1] === first;
const sevens = "\x07".repeat(length);

const caller = new Thread(() => {
  let wrong = 0;
  for (; !stop; calls++) {
    const way = calls & 3;
    if (way === 0) wrong += Math.min(...list) !== 7;
    else if (way === 1) wrong += String.fromCharCode(...list) !== sevens;
    else if (way === 2) wrong += !endsWithSeven(...list);
    else wrong += !endsWith(7, ...list);
  }
  return wrong;
});

for (let i = 0; i < 8000 || calls < 8000; i++) {
  const next = integers.slice();
  list[0] = 7.5;
  list = next;
}
stop = true;
console.log(caller.join());
