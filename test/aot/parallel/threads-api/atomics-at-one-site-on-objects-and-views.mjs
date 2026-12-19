// One call of Atomics gets an object, an array and a typed array.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
const add = (target, key) => Atomics.add(target, key, 1.5);
const [object, list, view] = [{ n: 1 }, [3], new Int32Array(1)];
console.log(add(object, "n"), add(list, 0), add(view, 0), object.n, list[0], view[0]);
