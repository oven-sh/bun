// Objects of the engine are weak keys. Takes how many handles to keep. Prints a result and the peak in megabytes.
import { readFileSync } from "node:fs";
const chunk = (await new Blob(["chunk"]).stream().getReader().read()).value;
const [kept, notes, inEngine] = [[], new WeakMap(), new Headers().keys().toArray()];
while (kept.length < +process.argv[2]) kept.push(chunk.slice());
for (let n = 0; n < 300_000; n++) {
  const key = kept.length ? chunk.slice() : new Request("http://a/");
  notes.set(key, new Uint8Array(2000).fill(1));
  if (n % 1000 === 0) (inEngine.push(key), await new Promise(resolve => setImmediate(resolve)));
}
for (let n = 0; n < inEngine.length; n++) if (notes.get(inEngine[n])[0] !== 1) process.exit(1);
console.log(kept.length + " " + (/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10));
