// A job without a handler settles its promise in the context it was scheduled in, also where it runs behind a compiled job.
import { AsyncLocalStorage } from "node:async_hooks";

const als = new AsyncLocalStorage();
const see = name => {
  console.log(name, als.getStore());
  if (!als.getStore()) process.exitCode = 1;
};
process.on("unhandledRejection", see);
const turn = () => new Promise(resolve => setImmediate(resolve));
const later = reason => new Promise((_, reject) => als.run("other", setImmediate, reject, reason));
const watched = name => ({
  get then() {
    see(name);
  },
});

async function returnsBehindAwait(make) {
  await null;
  return make();
}
async function resolvesBehindAwait(make) {
  await null;
  new Promise(resolve => resolve(make()));
}
async function givesBack(value) {
  return value;
}
async function awaitsWhatIsGivenBack(make) {
  for (let i = 0; i < 2; i++) await givesBack(make());
}
async function throwsBehindAwait(reason) {
  await null;
  throw reason;
}

for (const form of [returnsBehindAwait, resolvesBehindAwait, awaitsWhatIsGivenBack]) {
  als.run("a", form, () => later(form.name));
  await turn();
  await turn();
  als.run("b", form, () => Promise.resolve(watched(form.name)));
  await turn();
  als.run("c", form, () => turn().then(() => watched(form.name)));
  await turn();
  await turn();
  await turn();
}
als.run("d", () => void Promise.all([throwsBehindAwait("all"), givesBack(1)]));
await turn();
als.run(
  "e",
  () =>
    void later("chain")
      .then(value => value)
      .then(value => value),
);
