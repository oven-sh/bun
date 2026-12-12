// @ts-nocheck
// The look in front of an operation reads a method or a getter that is a closure. That ends what is known of the guards of shared classes.
// Env: BUN_JSC_useJSThreads=1
// STATISTIC: AssignedMemberChecks >= 2
// STATISTIC: AssignedMemberChecks <= 12
const adds = k => f =>
  function (n) {
    return f.call(this, n) + k;
  };
const addsThree = adds(3);
class Counter {
  k = 2;
  @addsThree plus(n) {
    return this.k + n;
  }
  @addsThree get value() {
    return this.k;
  }
  @addsThree get kept() {
    return 4;
  }
}
function calls(counter) {
  let sum = 0;
  for (let i = 0; i < 100; i++) sum += counter.plus(i);
  return sum;
}
function gets(counter) {
  let sum = 0;
  for (let i = 0; i < 100; i++) sum += counter.value;
  return sum;
}
function storesAndCalls(counter) {
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    counter.last = i;
    sum += counter.plus(i);
  }
  return sum;
}
function getsAndReads(counter) {
  let sum = 0;
  for (let i = 0; i < 100; i++) sum += counter.kept + counter.k;
  return sum;
}
function storesAndGets(counter) {
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    counter.last = i;
    sum += counter.kept;
  }
  return sum;
}
const counter = new Counter();
const all = () =>
  [calls(counter), gets(counter), storesAndCalls(counter), getsAndReads(counter), storesAndGets(counter)].join();
console.log(all());
console.log(new Thread(all).join());
new Thread(() => {
  counter.k = 5;
  Counter.prototype.plus = adds(7)(n => n);
  Object.defineProperty(Counter.prototype, "value", { get: adds(9)(() => 1) });
  Object.defineProperty(Counter.prototype, "last", { set() {} });
}).join();
console.log(all());

// The closure is not kept from one turn of a loop to the next.
class Flag {
  @addsThree read(n) {
    return n;
  }
}
const flag = new Flag();
const cells = new Int32Array(new SharedArrayBuffer(8));
const waiter = new Thread(() => {
  Atomics.store(cells, 0, 1);
  let seen;
  while ((seen = flag.read(0)) === 3);
  return seen;
});
while (!Atomics.load(cells, 0));
Atomics.wait(cells, 1, 0, 5);
Flag.prototype.read = adds(7)(n => n);
console.log(waiter.join());
