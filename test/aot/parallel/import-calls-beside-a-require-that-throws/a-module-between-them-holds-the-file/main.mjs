// A require() fails amid an import() of its importer: the modules between have loaded the CommonJS file that threw, which is no longer in the registry of modules when the import() comes to it.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

async function load(jobs, name, start) {
  for (let i = 0; i < jobs; i++) await null;
  try {
    await start();
    console.log(name, "loaded");
  } catch (error) {
    console.log(name, "failed:", error.message);
  }
}

const imported = load(11, "import", () => import("./importer.mjs"));
await load(2, "require", () => require("./middle.mjs"));
await imported;
await load(0, "import again", () => import("./importer.mjs"));
await load(0, "require again", () => require("./middle.mjs"));
