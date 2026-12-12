// A setter on Function.prototype is handed Thread, which leads to Thread.current, and so to the result of a thread.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let maker, found;
Object.defineProperty(Function.prototype, "shown", {
  set(value) {
    maker = this;
  },
});
Thread.shown = 1;
new Thread(() => {
  found = maker.current;
  return result;
}).join();
found.join().count = "text";
console.log(result.count + 1);
