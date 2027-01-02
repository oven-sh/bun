// The value of a promise can never cross.
import vm from "node:vm";
import { attempt } from "./room.mjs";

const { call, callDeeply, count, wait } = vm.runInThisContext(`/* bun:jsc */ ({
  call: f => f(),
  callDeeply(f, times) {
    (function descend() {
      try { descend(); } catch {}
      if (times-- > 0) f();
    })();
  },
  count: (...all) => all.length,
  wait: promise => promise.then(() => "fulfilled", error => "rejected " + (error.message ?? error)),
})`);
let obstacle = {};
for (let n = 0; n < 5000; n++) obstacle = new Proxy(obstacle, {});
const settled = () => Promise.resolve(obstacle);

attempt("settled", () => count(settled(), settled(), settled()));
attempt("next call", () => count(1, Promise.resolve(2)));

const { promise, resolve } = Promise.withResolvers();
attempt("pending", () => count(settled(), promise));
const waiting = wait(promise);
resolve(obstacle);
attempt("next call", () => count(1, Promise.resolve(2)));
console.log(await waiting);

// The engine fails to subscribe to some of these, and tries again once they have settled.
let hasCrossed = false;
(function descend() {
  try {
    call(descend);
  } catch {}
  if (hasCrossed) return;
  const { promise, reject } = Promise.withResolvers();
  promise.catch(() => {});
  try {
    hasCrossed = !!count(promise);
  } finally {
    reject(obstacle);
  }
})();
attempt("after an overflow", () => count(1, Promise.resolve(2)));

// These values only fail to cross as long as the stack is full.
const promises = [];
callDeeply(() => {
  const { promise, resolve } = Promise.withResolvers();
  try {
    (promises.push(promise), count(promise));
  } finally {
    resolve(Object.assign(new Date(), { a: 1 }));
  }
}, 1500);
console.log(...new Set(await Promise.all(promises.map(promise => wait(promise)))));
setTimeout(() => console.log("timer"), 1);
