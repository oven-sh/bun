// A job in a loop goes on without the queue only where nothing could tell.
const inEngine = process.argv.length > 2;
let seed = process.argv.length;
const next = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % 65521) % n;
let log = "";
const say = what => void (log += what + " ");
async function* count(name, n) {
  for (let i = 0; i < n; i++) (say(name + (await i) + (await "g")), yield i);
}
async function task(name, depth, shared) {
  for (let i = 0; i < 6; say(name + i++))
    try {
      // prettier-ignore
      switch (next(18)) {
        case 0: queueMicrotask(() => say(name + "job")); break;
        case 1: process.nextTick(() => say(name + "tick")); break;
        case 2: say(await Promise.resolve(name + i)); break;
        case 3: await Promise.reject(name + "no"); break;
        case 4: say(await { then: resolve => (say("then"), resolve(i)) }); break;
        case 5: if (depth) task(name + "x", depth - 1, shared); break;
        case 6: if (depth) await task(name + "y", depth - 1, shared); break;
        case 7: for await (const n of count(name, 3)) say(n); break;
        case 8: say((await { i }).i); break;
        case 9: await shared; break;
        default: say(await i);
      }
    } catch (reason) {
      say(await reason);
    }
}
async function follow(name, promise) {
  for (let i = 0; i < 4; i++) (await (i ? i : promise), say(name + i));
}
for (let round = 0; round < 300; round++) {
  const shared = new Promise(resolve => setImmediate(resolve));
  for (let n = next(2); n >= 0; n--) (task("ab"[n], 2, shared), say("called"));
  await new Promise(resolve => setImmediate(resolve));
  if (inEngine && round >= 100 && round % 20 === 0) {
    const promise = Bun.peek(crypto.subtle.digest("SHA-1", new Uint8Array(100)));
    await Promise.all([follow("p", promise), follow("q", promise)]);
  }
  console.log(log);
  log = "";
}
