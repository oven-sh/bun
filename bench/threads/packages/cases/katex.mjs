// launches: 6 (one process can miss the race, so a run of run.mjs is this many, up to the first failure)
import { finish, together } from "../lib.mjs";
import golden from "../golden/katex.json" with { type: "json" };
import katex from "katex";

// No warm-up: KaTeX publishes the metrics of each font size before it has filled them in.
function work(id) {
  return Array.from({ length: 150 }, (_, i) => {
    if (i < 3) together();
    return katex.renderToString(`${["\\normalsize", "\\scriptsize", "\\tiny"][i % 3]} \\overline{${id}}` + (i < 3 ? "" : `+\\frac{x^{${i}}}{\\sqrt{${id}}}`));
  });
}

await finish(id => new Thread(work, id), golden);
