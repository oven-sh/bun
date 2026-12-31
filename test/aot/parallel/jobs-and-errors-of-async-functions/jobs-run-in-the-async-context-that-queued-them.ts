import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<string>();
const say = (what: string) => console.log(what, store.getStore());

process.on("uncaughtException", error => {
  say("uncaught " + (error as Error).message);
});

function pending() {
  let resolve!: (value: number) => void;
  let reject!: (reason: number) => void;
  const promise = new Promise<number>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

function jobs(name: string) {
  queueMicrotask(() => {
    say(name + " job");
    store.enterWith(name + " entered");
    queueMicrotask(() => say(name + " job of a job"));
  });
  queueMicrotask(() => say(name + " next job"));
  queueMicrotask(() => {
    throw new Error(name);
  });
  queueMicrotask(() => say(name + " job behind the error"));
  const { promise, resolve } = pending();
  promise.then(value => say(name + " then " + value)).then(() => say(name + " second then"));
  promise.catch(() => {}).then(() => say(name + " then behind a catch"));
  queueMicrotask(() => resolve(1));
  const rejected = pending();
  rejected.promise.then(() => {}).catch(reason => say(name + " catch " + reason));
  store.run(name + " inner", () => rejected.reject(2));
}

async function waits(name: string) {
  await null;
  say(name + " awaited");
  jobs(name);
  await null;
  say(name + " awaited again");
  const value = await pendingInJob();
  say(name + " awaited a job " + value);
}

function pendingInJob() {
  const { promise, resolve } = pending();
  queueMicrotask(() => resolve(3));
  return promise;
}

for (let turn = 0; turn < 3; turn++) {
  store.run("a" + turn, () => jobs("a" + turn));
  jobs("none" + turn);
  store.run("b" + turn, () => waits("b" + turn));
  waits("alone" + turn);
  await new Promise(resolve => setTimeout(resolve, 0));
  console.log("turn");
}
store.enterWith("outer");
jobs("in outer");
waits("in outer");
await new Promise(resolve => setTimeout(resolve, 0));
say("end");
