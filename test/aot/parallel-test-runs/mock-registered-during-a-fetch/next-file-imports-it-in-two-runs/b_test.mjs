import { test } from "bun:test";
import { describeImport } from "./describe-import.mjs";
console.log("when the second file loads:", globalThis.evaluations ?? 0, "evaluations,", globalThis.factoryCalls ?? 0, "factory calls");
test("imports the file", async () => {
  // The import of the second run may begin to evaluate only now.
  const finishing = setInterval(() => globalThis.finishPart?.(), 1);
  const lines = [];
  for (const pending of globalThis.imports) lines.push(await describeImport(pending));
  const own = import("./part.mjs");
  lines.push(await describeImport(own), globalThis.evaluations ?? 0);
  lines.push((await own) === (await globalThis.imports[0]), (await own) === (await globalThis.imports[1]));
  clearInterval(finishing);
  console.log(lines.join(" | "));
});
