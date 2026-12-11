// The prototype of one Thread leads to Thread.current, and so to the result of another.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let found;
const other = new Thread(() => {});
const maker = Object.getPrototypeOf(other).constructor;
const thread = new Thread(() => {
  found = maker.current;
  return result;
});
thread.join();
found.join().count = "text";
console.log(result.count + 1, found === thread);
