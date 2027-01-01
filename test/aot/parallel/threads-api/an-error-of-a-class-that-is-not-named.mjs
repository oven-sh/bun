// A ConcurrentAccessError reaches a program that does not name the class.
// Env: BUN_OPTIONS=--useJSThreads
const restricted = Thread.restrict({ value: 1 });
try {
  new Thread(() => restricted.value).join();
} catch (error) {
  console.log(error.name, error.constructor.name, error instanceof Error, error instanceof TypeError);
}
