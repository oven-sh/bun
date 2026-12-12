const { createHook, executionAsyncId } = require("node:async_hooks");
const heard = [];
const ids = new Set();
const hook = createHook({
  init(id, type) {
    if (type !== "TickObject") return;
    ids.add(id);
    heard.push("init");
  },
  before: id => void (ids.has(id) && heard.push("before")),
  after: id => void (ids.has(id) && heard.push("after")),
}).enable();
process.nextTick(() => {
  heard.push("first " + ids.has(executionAsyncId()));
  process.nextTick(value => heard.push(value), "nested");
});
process.nextTick((a, b) => heard.push(a + b), 1, 2);
setImmediate(() => {
  hook.disable();
  console.log(heard.join());
});
