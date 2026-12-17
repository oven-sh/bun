import { test } from "bun:test";
import path from "./add.wasm";
import source add from "./add.wasm";
import source mul from "./mul.bin" with { type: "wasm" };

test("every form", async () => {
  const run = module => new WebAssembly.Instance(module).exports.add(3, 4);
  console.log(run(add), run(mul), (await import.source("./add.wasm")) === add, (await import.source(path)) === add);
  console.log(await import.source("./lazy.js").catch(error => error.code));
  const lazy = await import.defer("./lazy.js");
  console.log("loaded");
  console.log(lazy.value);
});
