// Prints by how many megabytes the peak grows with contexts that are used once.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const script = new vm.Script("total = items.length; read = () => total");
const before = (script.runInNewContext({ items: [] }), peak());
for (let n = 0; n < 4000; n++) {
  script.runInNewContext({ items: [n] });
  if (n % 20 === 0) await new Promise(resolve => setImmediate(resolve));
}
console.log(JSON.stringify(peak() - before));
