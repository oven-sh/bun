import { createRequire } from "node:module";
try {
  console.log("create-require-of-a-name:", createRequire(import.meta.url)("./importer.mjs").read());
} catch (error) {
  console.log("create-require-of-a-name:", error.constructor.name);
}
export {};
