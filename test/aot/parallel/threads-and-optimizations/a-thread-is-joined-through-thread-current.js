// Thread.current is a second way to a Thread and to its result.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let found;
const other = new Thread(() => {});
const thread = new Thread(() => {
  found = Thread.current;
  return result;
});
thread.join();
found.join().count = "text";
found.label = "label";
console.log(result.count + 1, thread.label, found === thread, found === other);
