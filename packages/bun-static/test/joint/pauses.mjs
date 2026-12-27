// Prints how many times as long a young collection of the engine takes if it has new wrappers to look at.
import { edenGC } from "bun:jsc";
import { Agent } from "node:https";

async function pause(count) {
  for (let n = 0; n < count; n++) Bun.YAML.parse("1", undefined, () => n);
  await new Promise(resolve => setTimeout(resolve));
  const start = performance.now();
  edenGC();
  return performance.now() - start;
}

const [keyCount, listenerCount, wrapperCount] = process.argv.slice(2).map(Number);
const [agent, keys] = [new Agent(), Array.from({ length: keyCount }, () => ({}))];
for (const cert of keys) agent.getName({ cert });
process.setMaxListeners(0);
// The first few cells of a kind have no neighbors.
for (let n = 0; n < 20; n++) process.on("SIGWINCH", () => n);
for (let n = 0; n < listenerCount; n++) process.on("SIGWINCH", pause);
Bun.gc(true);
const ratios = [];
for (let n = 0; n < 41; n++) ratios.push((await pause(wrapperCount)) / (await pause(0)));
console.log(ratios.sort((a, b) => a - b)[20], keys.length);
