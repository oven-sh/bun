// A MessagePort has the methods of NodeEventTarget though node:worker_threads is not loaded, and what they are handed reaches the listeners.
const { port1, port2 } = new MessageChannel();
let n = 0;
const box = { v: 1 };
port1.on("x", o => {
  o.v = "changed";
  n++;
});
port1.addEventListener("x", e => {
  e.detail.w = 2;
  console.log(e.constructor.name, e.target === port1);
});
console.log(
  port1.emit("x", box),
  n,
  JSON.stringify(box),
  port1.listenerCount("x"),
  port1.eventNames(),
  port1.getMaxListeners(),
);
port1
  .on("y", {
    handleEvent(v) {
      console.log("handleEvent", v);
    },
  })
  .emit("y", 4);
port1.addEventListener("message", e => console.log(e.constructor.name, e.data));
port1.once("message", function (m) {
  console.log(m, this === port1);
  this.close(e => console.log(e.type, e.target === port1));
});
port2.postMessage("hello");
console.log(
  port1 instanceof EventTarget,
  port1 instanceof MessagePort,
  Object.getPrototypeOf(MessagePort).name,
  MessagePort.defaultMaxListeners,
);

const other = new MessageChannel();
const heir = Object.create(other.port1);
const count = () => void n++;
console.log(heir.on("z", count) === heir, other.port1.emit("z"), n, heir.off("z", count).listenerCount("z"));
other.port1.removeEventListener = (type, listener) => console.log(type, listener === count);
other.port1.off("z", count);
