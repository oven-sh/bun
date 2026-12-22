// Loops read two names off what factories in another file make. Two files lie between the loops' and the classes'.
// The names are those of a family in one loop, and those of two unrelated classes in the other.
// STATISTIC: HierarchiesExpectedByNames >= 2
import made from "./library.cjs";
const library = new Proxy(made, {});
function sumOf(...buffers) {
  let sum = 0;
  for (let i = 0; i < buffers.length; i++) {
    const buffer = buffers[i];
    while (buffer.left() >= 1) sum += buffer.takeNumber();
  }
  return sum;
}
function drain(...queues) {
  let all = "";
  for (let i = 0; i < queues.length; i++) {
    const queue = queues[i];
    while (!queue.isDrained()) all += queue.drainOne();
  }
  return all;
}
globalThis.sumOf = sumOf;
globalThis.drain = drain;
for (let turn = 0; turn < 3; turn++) {
  console.log(
    globalThis.sumOf(library.makeBuffer("text", "some text"), library.makeBuffer("doubled", [turn, 0.5])),
    globalThis.sumOf(
      library.makeBuffer("bytes", new Uint8Array(40).fill(turn)),
      library.makeBuffer("reversed", [1, "a", 2]),
    ),
  );
  console.log(globalThis.drain(library.makeQueue(false)), globalThis.drain(library.makeQueue(true)));
}
let left = 4;
const named = (...entries) => Object.fromEntries(entries);
console.log(globalThis.sumOf(named(["left", () => left--], ["takeNumber", () => 0.5])));
console.log(globalThis.drain(named(["isDrained", () => left++ > 2], ["drainOne", () => "x"])));
console.log(globalThis.sumOf(library.makeBuffer("buffer", "")));
const own = library.makeBuffer("text", "text");
own["take" + "Number"] = function () {
  this.position += 2;
  return "own";
};
console.log(globalThis.sumOf(own));
Object.getPrototypeOf(own)["take" + "Number"] = function () {
  this.position = this.data.length;
  return -1;
};
console.log(globalThis.sumOf(library.makeBuffer("text", "text")));
const countdown = library.makeQueue(true);
Object.setPrototypeOf(countdown, Object.getPrototypeOf(library.makeQueue(false)));
countdown.items = ["a", "b"];
console.log(globalThis.drain(countdown));
try {
  globalThis.sumOf(null);
} catch (error) {
  console.log(error.name);
}
try {
  globalThis.drain(named(["isDrained", () => false]));
} catch (error) {
  console.log(error.name);
}
