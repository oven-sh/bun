import { finish, together } from "../lib.mjs";
import golden from "../golden/magic-string.json" with { type: "json" };
import MagicString from "magic-string";

function work(id) {
  together();
  return Array.from({ length: 200 }, (_, i) => {
    const line = `const value${"x".repeat(id)} = compute(${i});\n`;
    const s = new MagicString(line.repeat(100));
    for (let n = 0; n < 100; n += 3) s.overwrite(n * line.length, n * line.length + 5, "let");
    return s.toString() + s.generateMap({ hires: true }).mappings;
  });
}

await finish(id => new Thread(work, id), golden);
