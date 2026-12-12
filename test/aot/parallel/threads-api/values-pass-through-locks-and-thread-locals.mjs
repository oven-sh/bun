// What passes through hold(), asyncHold() and a ThreadLocal comes out as it went in.
// Env: BUN_OPTIONS=--useJSThreads
const lock = new Lock();
const local = new ThreadLocal();
local.value = { next: x => x + 1 };
console.log(lock.hold(() => local.value).next("a"), new Thread(() => local.value).join());
console.log(await lock.asyncHold(() => ({ then: resolve => resolve(4) })));
await lock.asyncHold(() => Promise.reject({ reason: 5 })).catch(error => console.log(error.reason));
