// A loop takes the methods that the iterator of a stream has, and reads each once.
function source() {
  let n = 0;
  const pull = c => (n++ < 3 ? c.enqueue(n) : c.close());
  return new ReadableStream({ pull, cancel: why => console.log("cancel", why) }).values();
}
async function first(steps) {
  for await (const x of steps) return x;
}
async function throwInto(steps) {
  const outer = (async function* () {
    yield* steps;
  })();
  return (await outer.next(), (await outer.throw("thrown")).value);
}
const lasting = Object.assign(source(), { return: undefined });
console.log(await first(lasting), await first(lasting));
await first(Object.assign(source(), { return: (...given) => (console.log(given.length), {}) }));
console.log(await throwInto(Object.assign(source(), { throw: value => ({ value }) })));
await first(Object.defineProperty(source(), "next", { get: () => (console.log("next"), () => ({})) }));
await throwInto(source()).catch(error => console.log(error.message));
Object.getPrototypeOf(lasting).throw = value => ({ value });
console.log(await throwInto(source()));
