// An error lists the async functions that wait for the promise of a resolve function that the promise of the error was handed to: p.then(resolve, reject).
import { AsyncLocalStorage } from "node:async_hooks";
class Query extends Promise<unknown> {
  static get [Symbol.species]() {
    return Promise;
  }
  run: () => Promise<unknown>;
  constructor(run: () => Promise<unknown>) {
    super(() => {});
    this.run = run;
  }
  then(onFulfilled: any, onRejected: any): any {
    return this.run().then(onFulfilled, onRejected);
  }
}
const origins: Record<string, () => Promise<unknown>> = {
  thrown: async () => {
    await null;
    throw new Error("boom");
  },
  native: () => Bun.file("/nonexistent/file/for/this/test").text(),
};
type Wrap = (start: () => Promise<unknown>) => PromiseLike<unknown>;
const shapes: Record<string, Wrap> = {
  withResolvers: start => {
    const { promise, resolve, reject } = Promise.withResolvers();
    start().then(resolve, reject);
    return promise;
  },
  thenable: start =>
    <any>{
      then(resolve: any, reject: any) {
        start().then(resolve, reject);
      },
    },
  subclass: start => new Query(start),
  promiseResolveThenable: start =>
    Promise.resolve(<any>{
      then(resolve: any, reject: any) {
        start().then(resolve, reject);
      },
    }),
  twoLinks: start => {
    const a = Promise.withResolvers();
    const b = Promise.withResolvers();
    start().then(a.resolve, a.reject);
    a.promise.then(b.resolve, b.reject);
    return b.promise;
  },
  closure: start => {
    const { promise, resolve, reject } = Promise.withResolvers();
    start().then(value => resolve(value), reject);
    return promise;
  },
  catchReject: start => {
    const { promise, reject } = Promise.withResolvers();
    start().catch(reject);
    return promise;
  },
  secondReaction: start => {
    const a = Promise.withResolvers();
    const p = start();
    p.then(
      () => {},
      () => {},
    );
    p.then(a.resolve, a.reject);
    return a.promise;
  },
};
const frames = (error: unknown) =>
  Array.from(String((error as Error).stack).matchAll(/^\s+at async (\S+)/gm), m => m[1]).join(",");
async function trace(origin: () => Promise<unknown>, wrap: Wrap) {
  async function getUser() {
    return await wrap(origin);
  }
  async function run() {
    await getUser();
  }
  try {
    await run();
  } catch (error) {
    return frames(error);
  }
  return "did not throw";
}
for (const als of [false, true])
  for (const o of Object.keys(origins))
    for (const s of Object.keys(shapes)) {
      const go = () => trace(origins[o], shapes[s]);
      console.log(als ? "als" : "plain", o, s, "=>", await (als ? new AsyncLocalStorage().run({}, go) : go()));
    }
for (const limit of [10, Infinity]) {
  Error.stackTraceLimit = limit;
  for (const o of Object.keys(origins)) {
    const caught = Promise.withResolvers<unknown>();
    async function again() {
      await null;
      try {
        const d = Promise.withResolvers();
        origins[o]().then(d.resolve, d.reject);
        promise.then(d.resolve, d.reject);
        await d.promise;
      } catch (error) {
        caught.resolve(error);
      }
    }
    const promise: Promise<void> = again();
    console.log("limit", limit, o, "cycle =>", frames(await caught.promise));
  }
}
