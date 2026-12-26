// Streams do not use what a program has put on the prototype of promises before they are loaded.
import { log } from "./common.js";

const { then } = Promise.prototype;
Promise.prototype.then = function (...callbacks) {
  const promise = then.apply(this, callbacks);
  return { then: (...others) => promise.then(...others) };
};
async function* chunks() {
  yield "a";
  yield await new Promise(resolve => setImmediate(resolve, "b"));
}
setImmediate(async () => {
  log([...(await new Response(chunks()).bytes())]);
  log(await new Blob(["c"]).stream().pipeThrough(new TransformStream()).text());
});
