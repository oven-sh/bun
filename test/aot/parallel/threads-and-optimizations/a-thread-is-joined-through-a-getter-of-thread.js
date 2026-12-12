// A getter of its own is handed Thread, which leads to Thread.current, and so to the result of a thread.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let maker, found;
Object.defineProperty(Thread, "shown", {
  get() {
    maker = this;
  },
});
console.log(Thread.shown);
new Thread(() => {
  found = maker.current;
  return result;
}).join();
found.join().count = "text";
console.log(result.count + 1);
