import { test } from "bun:test";

test("require() with the own type under a made name comes first: an import gets its object", async () => {
  const name = import.meta.dir + "/f" + String.fromCharCode(46) + "json";
  const required = require(name, { type: "json" });
  const imported = (await import("./f.json")).default;
  console.log("f", required === imported, require("./f.json") === required);
});
