// An initializer hands its class to another thread, which reads a static field that may not be defined yet.
// Env: BUN_JSC_useJSThreads=1
let readers = 0;
const isSound = last => last === undefined || last.length === 9;

let seenFirst;
const readerOfFirst = new Thread(() => {
  let found;
  for (readers++; !(found = seenFirst););
  return isSound(found.last);
});
while (readers < 1);
class First {
  static shown = void (seenFirst = this);
  static a = new Float64Array(60000);
  static b = new Float64Array(60000);
  static c = new Float64Array(60000);
  static last = new Float64Array(9);
}
console.log(readerOfFirst.join());

let seenSecond;
const readerOfSecond = new Thread(() => {
  let found;
  for (readers++; !(found = seenSecond););
  return isSound(found.last);
});
while (readers < 2);
class Second {
  static shown = void (seenSecond = this);
  static a = new Float64Array(60000);
  static b = new Float64Array(60000);
  static c = new Float64Array(60000);
  static last = new Float64Array(9);
}
console.log(readerOfSecond.join());

let seenThird;
const readerOfThird = new Thread(() => {
  let found;
  for (readers++; !(found = seenThird););
  return isSound(found.last);
});
while (readers < 3);
class Third {
  static shown = void (seenThird = this);
  static a = new Float64Array(60000);
  static b = new Float64Array(60000);
  static c = new Float64Array(60000);
  static last = new Float64Array(9);
}
console.log(readerOfThird.join());
