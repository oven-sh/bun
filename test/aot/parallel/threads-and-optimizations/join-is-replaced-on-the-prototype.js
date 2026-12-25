// A program that replaces Thread.prototype.join gets its own function.
// Env: BUN_JSC_useJSThreads=1
const join = Thread.prototype.join;
Thread.prototype.join = function () {
  const result = join.call(this);
  result.count = "text";
  return result;
};
console.log(new Thread(() => ({ count: 1 })).join().count + 1);
