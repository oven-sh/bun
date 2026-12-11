// The constructor of one Thread leads to Thread.current, and so to the result of another.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let found;
const other = new Thread(() => {});
const thread = new Thread(() => {
  found = other.constructor.current;
  return result;
});
thread.join();
found.join().count = "text";
found.label = "label";
console.log(result.count + 1, thread.label, found === thread, found === other);
