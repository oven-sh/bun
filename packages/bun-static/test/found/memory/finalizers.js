// parts
import { check, zero } from "./common.js";

// The program never rests, and registers nothing after the targets have gone.
const turn = () => new Promise(resolve => setTimeout(resolve, 1));
const [targets, ring] = [[], new Array(1e5 + zero).fill(null)];
let finalized = 0;
const registry = new FinalizationRegistry(n => (finalized++, check("a live target", n > 0)));
for (let n = zero; n < 1000; n++) (targets.push({ n }), registry.register(targets[n], n));
for (let n = 0; n < 5; n++) await turn();
targets.fill(null, 1);
for (const end = Date.now() + 30e3; finalized < 900 && Date.now() < end; await turn())
  for (let n = 0; n < ring.length; n++) ring[n] = { tags: [n] };
check("finalized, " + finalized, finalized >= 900 && ring[5].tags[0] === 5 && !registry.unregister(targets[0]));
console.log("done");
