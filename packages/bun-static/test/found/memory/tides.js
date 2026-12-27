// open
import { check, zero } from "./common.js";

// A buffer that comes and goes is no reason to look for dead targets each time.
// Only if the build misses the class does it take a search to clear one. Otherwise any collection does, and targets.test.ts counts those.
const Reference = [WeakRef][zero];
const turn = () => new Promise(f => setImmediate(f));
let [searches, references] = [0, []];
for (let n = zero; n < 50; n++) {
  let bytes = new Uint8Array(3e7 + n);
  references = [new Reference({ n })];
  await turn();
  check("the buffer", bytes.length > n);
  bytes = undefined;
  for (let k = zero; k < 100; k++) references.push(new Reference({ k }));
  searches += !references[0].deref();
}
check("few searches", searches < 5);
console.log("done");
