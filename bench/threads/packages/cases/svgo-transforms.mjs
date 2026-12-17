import { finish, together } from "../lib.mjs";
import golden from "../golden/svgo-transforms.json" with { type: "json" };
import { optimize } from "svgo";

// No CSS, so that css-tree does not fail first: svgo reads the numbers of a transform with one /g regular expression.
async function work(id) {
  const outputs = [];
  together();
  for (let i = 0; i < 1000; i++) {
    const shapes = `<g transform="translate(${id + 100}.5 ${i}) scale(${id + 2} 3)"/>`.repeat(5);
    outputs.push(optimize(`<svg>${shapes}</svg>`, { plugins: ["convertTransform"] }).data);
    await new Promise(setImmediate); // Only after it yields does a thread see another's lastIndex.
  }
  return outputs;
}

await finish(id => new Thread(work, id), golden);
