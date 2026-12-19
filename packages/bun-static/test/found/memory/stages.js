// open
import { large, staysSmall, zero } from "./common.js";

// A target holds a key, whose value is a cycle. Each is found dead by another part of the runtime.
const [weak, references] = [new WeakMap(), []];
function add(n) {
  const [key, ring] = [{ n }, { text: large(n), next: null }];
  weak.set(key, (ring.next = ring));
  references.push(new WeakRef([key]));
  return weak.get(key).next.text.length;
}
for (let n = zero; n < 80000; n++) if (add(n) && n % 16 === 0) await new Promise(f => setImmediate(f));
staysSmall("three stages of garbage", () => references.length);
console.log("done");
