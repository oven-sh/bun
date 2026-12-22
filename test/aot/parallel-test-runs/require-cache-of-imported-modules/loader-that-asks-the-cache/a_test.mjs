import { test, vi } from "vitest";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { value } from "./module.mjs";
console.log("SAID imported", value);
test("entry", async () => {
  const require = createRequire(import.meta.url);
  const path = fileURLToPath(new URL("./module.mjs", import.meta.url));
  const say = what => {
    const entry = require.cache[path];
    console.log(
      "SAID",
      what,
      entry && [entry.loaded, entry.parent === undefined, entry.exports.value, typeof entry.exports.read].join(),
    );
  };
  let runs = 0;
  const load = file => {
    const entry = require.cache[file];
    if (entry?.loaded) return entry.exports;
    runs++;
    return { value: "read from disk" };
  };
  console.log("SAID", load(path).value, runs);
});
