// Object.assign() hands Thread to a setter on Function.prototype. That leads to Thread.current, and so to the result of a thread.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let maker, found;
Object.defineProperty(Function.prototype, "shown", {
  set(value) {
    maker = this;
  },
});
Object.assign(Thread, JSON.parse(`{ "shown": 1 }`));
new Thread(() => {
  found = maker.current;
  return result;
}).join();
found.join().count = "text";
console.log(result.count + 1);
