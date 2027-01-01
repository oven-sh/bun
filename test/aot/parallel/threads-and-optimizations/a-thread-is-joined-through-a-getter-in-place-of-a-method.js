// A getter in the place of a method that all functions inherit is handed Thread, which leads to the result of a thread.
// Env: BUN_JSC_useJSThreads=1
const result = { count: 1 };
let maker, found;
Object.defineProperty(Function.prototype, "toString", {
  get() {
    maker = this;
  },
});
console.log(Thread.toString);
new Thread(() => {
  found = maker.current;
  return result;
}).join();
found.join().count = "text";
console.log(result.count + 1);
