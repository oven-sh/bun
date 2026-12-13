import { bench, run } from "../runner.mjs";

const url = "http://localhost:3000/";
const clonable = new Request(url);

bench("request.clone().method", () => {
  return clonable.clone().method;
});

bench("new Request(url).method", () => {
  return new Request(url).method;
});

// A Request that is made with a signal, or copied from one that has a signal, gets a signal of its own.
const controller = new AbortController();
const init = { signal: controller.signal };
const clonableWithSignal = new Request(url, init);

bench("new Request(url, { signal }).method", () => {
  return new Request(url, init).method;
});

bench("request.clone().method, with a signal", () => {
  return clonableWithSignal.clone().method;
});

// The cost is per signal that can abort the Request.
const controllers = [new AbortController(), new AbortController(), new AbortController()];
const clonableWithThree = new Request(url, { signal: AbortSignal.any(controllers.map(it => it.signal)) });

bench("request.clone().method, with a signal of 3", () => {
  return clonableWithThree.clone().method;
});

await run();
