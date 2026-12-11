// A value that may be a Thread among much else leads to Thread.current, and so to the result of another.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let found;
const other = new Thread(() => {});
const maker = [other, new Map(), new Set(), [], /a/, new Date(), new Error()][process.argv.length >> 8].constructor;
const thread = new Thread(() => {
  found = maker.current;
  return result;
});
thread.join();
found.join().count = "text";
console.log(result.count + 1, found === thread);
