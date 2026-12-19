// The store of `list` is mirrored in a variable, outside of any operation of the input.
// Env: BUN_JSC_useJSThreads=1
function Base() {}
globalThis.__Base = Base;
Base.list = [];
Base.prototype.inherited = [];
new Thread(() => {
  const instance = new Base();
  Base.list.push(1);
  instance.inherited.push(1);
}).join();
console.log(Base.list.length, Base.prototype.inherited.length);
export {};
