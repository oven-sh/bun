// Prints how many cycles the first trace leaves.
import { trace } from "./trace.js";

const Box = new Function(`/* bun:jsc */
  const all = [];
  return class Box${process.pid} {
    constructor(o) {
      this.o = o;
      all.push(new WeakRef(this));
    }
    static count = () => all.filter(ref => ref.deref()).length;
  };
`)();

function makeCycle() {
  const o = { rows: Array.from({ length: 200 }, (_, n) => ({ n, text: "x" + n })) };
  o.box = new Box(o);
}
for (let n = 0; n < 1400; n++) makeCycle();
await new Promise(resolve => setTimeout(resolve, 1));
trace();
console.log(Box.count());
