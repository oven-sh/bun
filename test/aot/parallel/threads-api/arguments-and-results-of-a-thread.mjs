// A function that is also called directly gets other types, and fewer arguments, as the function of a thread.
// Env: BUN_OPTIONS=--useJSThreads
function add(a, b) {
  return a + b;
}
console.log(
  add(1, 2),
  new Thread(add, "a", [1]).join(),
  new Thread(add, 1).join(),
  new Thread(add, ...[1.5, 2]).join(),
);

const returned = { value: 1 };
new Thread(() => returned).join().value = "returned";
const thrown = { count: 1 };
try {
  new Thread(() => {
    throw thrown;
  }).join();
} catch (error) {
  error.count = "thrown";
}
console.log(returned.value + 1, thrown.count + 1);
