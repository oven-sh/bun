import { checkpoint, log } from "./common.js";

let target;
addEventListener("a", function (event) {
  ({ target } = event);
  log(this === undefined, target === globalThis, target === event.currentTarget, target === event.composedPath()[0]);
  log(target.JSON.stringify([1]), target.btoa("a"), typeof target.Bun.version);
});
dispatchEvent(new Event("a"));
checkpoint();
target.addEventListener("b", () => log("b"), { once: true });
log(target.dispatchEvent(new Event("b")), dispatchEvent(new Event("b")));
