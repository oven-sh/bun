import { serialize } from "node:v8";
import { peak } from "./peak.mjs";

// Only a listener of the engine leads to very many objects, when the lack of memory starts a search for cycles.
const tree = depth => ({ left: depth ? tree(depth - 1) : null, right: depth ? tree(depth - 1) : null });
const isBelow = share => peak() < share * process.env.BUN_STATIC_MEMORY_MB;
const [{ port1 }, bytes, copies] = [new MessageChannel(), serialize("a".repeat(1e6)), []];
function listen() {
  const trees = [];
  while (isBelow(0.7)) trees.push(tree(14));
  port1.addEventListener("ask", () => console.log(trees[9].left !== trees[9].right && copies.length > 0, peak()));
}
listen();
while (isBelow(0.92)) {
  copies.push(bytes.toReversed());
  await new Promise(resolve => setImmediate(resolve));
}
port1.dispatchEvent(new MessageEvent("ask"));
port1.close();
