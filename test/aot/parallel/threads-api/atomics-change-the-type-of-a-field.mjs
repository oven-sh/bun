// What Atomics stores in a field need not have the type of what the rest of the program stores there.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
const plusOne = box => box.value + 1;
const replaced = { value: 1 };
console.log(plusOne(replaced));
Atomics.store(replaced, "value", "text");
console.log(plusOne(replaced));

const overflows = { count: 2147483647 };
console.log(Atomics.add(overflows, "count", 1), overflows.count + 1);

const big = { bits: 1n };
console.log(Atomics.xor(big, "bits", 2n), big.bits);
