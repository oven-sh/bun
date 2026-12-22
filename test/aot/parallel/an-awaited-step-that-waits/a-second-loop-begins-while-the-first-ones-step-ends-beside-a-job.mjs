// A second loop over one generator begins while the first loop's step ends in the body's own part, a job between them.
const log = [],
  extra = () => {
    queueMicrotask(() => log.push("m"));
  };
let kick;
async function* body() {
  await null;
  yield 1;
  kick();
}
const held = body(),
  things = { [Symbol.asyncIterator]: () => held };
async function b() {
  for await (const v of things) log.push("b" + v);
  log.push("b end");
}
kick = () => {
  extra();
  b();
};
async function a() {
  for await (const v of things) log.push("a" + v);
  log.push("a end");
}
await a();
await new Promise(r => setTimeout(r, 5));
console.log(log.join());
