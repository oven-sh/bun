// A program that runs for a while: event emitters and targets.
import { EventEmitter } from "node:events";
class Bus extends EventEmitter {
  constructor() {
    super({ captureRejections: true });
    this.counts = {};
  }
  emit(name, ...all) {
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    return super.emit(name, ...all);
  }
}
const bus = new Bus();
let sum = 0;
bus.on("a", n => {
  sum += n;
});
bus.on("a", function (n, m = 1) {
  this.last = n * m;
});
bus.prependListener("a", n => {
  if (n === 50) bus.emit("b", n);
});
bus.once("b", n => {
  sum += n * 1000;
});
const many = Array.from({ length: 9 }, (_, i) => n => {
  sum += n % (i + 2);
});
many.forEach(f => bus.on("c", f));
for (let i = 0; i < 60000; i++) {
  bus.emit("a", i, 2);
  if (i % 10 === 0) bus.emit("c", i);
  if (i === 30000) many.forEach((f, k) => k % 2 && bus.off("c", f));
}
console.log(sum, JSON.stringify(bus.counts), bus.listenerCount("c"), bus.last, bus.eventNames().join());
bus.on("error", e => console.log("caught", e.message));
bus.on("async", async n => {
  await null;
  throw new Error("rejected " + n);
});
bus.emit("async", 5);
await new Promise(r => setImmediate(r));
const target = new EventTarget();
let order = [];
target.addEventListener(
  "x",
  e => {
    order.push("a");
    e.preventDefault();
  },
  { once: true },
);
target.addEventListener("x", {
  handleEvent(e) {
    order.push("b" + e.defaultPrevented);
    e.stopImmediatePropagation();
  },
});
target.addEventListener("x", () => order.push("never"));
for (let i = 0; i < 2000; i++) {
  const free = target.dispatchEvent(new Event("x", { cancelable: true }));
  if (i < 2) order.push(free);
}
console.log(order.slice(0, 6).join(), order.length);
