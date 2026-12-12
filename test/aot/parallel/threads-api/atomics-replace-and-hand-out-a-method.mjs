// A method that Atomics replaces is no longer called, and one that it hands out is called with anything.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
class Adder {
  add(x) {
    return x + 1;
  }
}
const adder = new Adder();
console.log(adder.add(1));
const before = Atomics.exchange(Adder.prototype, "add", x => x * 10);
console.log(adder.add(1), before("a"));
