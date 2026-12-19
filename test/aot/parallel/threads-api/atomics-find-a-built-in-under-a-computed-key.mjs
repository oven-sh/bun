// Atomics reads a built-in function that the program does not name.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
const key = { toString: () => ["reduce", "Right"].join("") };
console.log(Atomics.load(Array.prototype, key).call([1, 2], (a, b) => a - b));
