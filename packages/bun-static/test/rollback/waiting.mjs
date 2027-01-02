// There is no room for the context to cross as the program begins to wait for a promise of the engine.
import { AsyncLocalStorage } from "node:async_hooks";
import vm from "node:vm";
import { attempt, leave, release } from "./room.mjs";

const { promise, resolve, kept } = vm.runInThisContext("/* bun:jsc */ ({ ...Promise.withResolvers(), kept: [] })");
const storage = new AsyncLocalStorage();
const objects = Array.from({ length: 270_000 }, (_, n) => ({ n }));
const wait = async () => await promise;
storage.run({}, () => kept.push(0));

let next = 0;
while (next < 260_000) kept.push(objects[next++]);
leave(3);
attempt("fill", () => {
  for (; next < objects.length; next++) kept.push(objects[next]);
});
const first = storage.run({}, wait).catch(error => error.message ?? error);
release();
const second = wait();
resolve("settled");
console.log(await first, await second);
