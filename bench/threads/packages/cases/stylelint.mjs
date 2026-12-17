import { finish, same, together } from "../lib.mjs";
import golden from "../golden/stylelint.json" with { type: "json" };
import stylelint from "stylelint";

async function work(id) {
  const config = { rules: { "declaration-property-value-no-unknown": true, "color-no-invalid-hex": true, "length-zero-no-unit": true } };
  const me = Thread.current.id;
  together();
  const outputs = [];
  for (let i = 0; i < 15; i++) {
    const code = Array.from({ length: 15 }, (_, n) => `.t${id} { margin: ${i}px ${n}em ${id}px; top: bad${id}x${i}x${n}; border: ${n}px solid #${id}${i}; }`).join("\n");
    const { results } = await stylelint.lint({ code, config });
    same("has warnings", results[0].warnings.length >= 15, true);
    outputs.push(results[0].warnings.map(w => `${w.line}:${w.column} ${w.text}`).sort().join("\n"));
  }
  // Awaiting the package's cached import() promise can move every caller to one thread, which hides the race.
  same("thread after the awaits", Thread.current.id, me);
  return outputs;
}

await finish(id => new Thread(work, id), golden);
