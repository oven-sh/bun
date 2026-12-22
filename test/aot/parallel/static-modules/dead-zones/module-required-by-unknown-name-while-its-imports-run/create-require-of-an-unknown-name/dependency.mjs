import { createRequire } from "node:module";
try {
  console.log(
    "create-require-of-an-unknown-name:",
    createRequire(import.meta.url)(process.env.NAME_OF_NO_FILE ?? "./importer.mjs").read(),
  );
} catch (error) {
  console.log("create-require-of-an-unknown-name:", error.constructor.name);
}
export {};
