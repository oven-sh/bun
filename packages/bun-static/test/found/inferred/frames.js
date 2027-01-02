// An async function is lowered once for each number of arguments, and its registers are numbered anew each time.
async function f(a, b) {
  const first = await Promise.resolve(Promise.resolve(a));
  return [first].map(() => (b = a + b));
}
const zero = process.argv.length - 2;
console.log(typeof [f, zero][zero]);
console.log(f);
for (const n of [zero, 1]) console.log(await f(), await f(n), await f(n, 2), await f(n, 2, 3), await f(...[n, 4]));
