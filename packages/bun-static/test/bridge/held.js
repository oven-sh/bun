// Prints by how much tracing raises the peak, when only the engine holds the program's state.
import { readFileSync } from "node:fs";
import { trace } from "./trace.js";

// Only the engine runs text that is not known until now and mentions bun:jsc.
const Box = new Function(`/* bun:jsc */
  const [all, roots] = [[], []];
  return class Box${process.pid} {
    constructor(o) {
      if ((this.o = o)) all.push(new WeakRef(this));
    }
    static hold = o => void roots.push(o);
    static count = () => all.filter(ref => ref.deref()).length;
  };
`)();

function makeState() {
  const [rows, boxes] = [[], Array.from({ length: 50 }, () => new Box())];
  for (let n = 0; n < 400000; n++) rows.push({ numbers: [n], first: boxes[n % 50], second: boxes[n % 47] });
  Box.hold(rows);
  for (let n = 0; n < 100; n++) {
    const o = { rows };
    o.box = new Box(o);
  }
}

const peak = () => /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
makeState();
await new Promise(resolve => setTimeout(resolve, 1));
const before = peak();
trace();
console.log(JSON.stringify({ cycles: Box.count(), megabytes: peak() - before }));
