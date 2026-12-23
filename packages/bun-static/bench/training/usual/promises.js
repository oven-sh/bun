// Queues of asynchronous work.

import { nothing, repeat, text } from "../common.js";

function limited(most) {
  const waiting = [];
  return async work => {
    if (most-- <= 0) await new Promise(resolve => waiting.push(resolve));
    return work().finally(() => (most++, waiting.shift()?.()));
  };
}
async function attempt(n) {
  await (n % 2 ? { then: resolve => queueMicrotask(resolve) } : new Promise(process.nextTick));
  if (n % 3 === 0) throw Object.assign(new Error(text(n)), { code: "EAGAIN" });
  return n;
}
async function* pages(count) {
  try {
    for (let n = 0; n < count; n++) yield await attempt(n).catch(error => error.code);
  } finally {
    await Promise.resolve();
  }
}
// As transpilers write an asynchronous function.
const drive = steps =>
  new Promise((resolve, reject) => {
    function step({ done, value }) {
      if (done) return resolve(value);
      Promise.resolve(value).then(value => step(steps.next(value)), reject);
    }
    step(steps.next());
  });
function* twice(n) {
  return (yield attempt(n)) + (yield n);
}

const limit = limited(2);
await repeat(100, async n => {
  await Promise.allSettled([1, 2, 3, 4].map(k => limit(() => attempt(n + k))));
  await Promise.race([Promise.all([drive(twice(n)), n]), Promise.withResolvers().promise]).catch(nothing);
  for await (const page of pages(4)) if (page === n % 5) break;
  await Promise.reject(n).then(nothing, nothing);
});
