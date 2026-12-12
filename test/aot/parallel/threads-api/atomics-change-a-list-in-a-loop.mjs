// Atomics changes the kind of the elements of an array, and its length, under a loop that reads it.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
const list = [1, 2, 3];
for (let i = 0; i < 3; i++) {
  console.log(list[i]);
  if (i === 0) Atomics.add(list, 1, 0.5);
  else Atomics.store(list, "length", 2);
}
