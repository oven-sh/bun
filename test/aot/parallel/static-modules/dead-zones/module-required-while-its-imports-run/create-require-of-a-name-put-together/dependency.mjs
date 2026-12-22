import { createRequire } from "node:module";
try {
  console.log(
    "create-require-of-a-name-put-together:",
    createRequire(import.meta.url)(["./importer", "mjs"].join(".")).read(),
  );
} catch (error) {
  console.log("create-require-of-a-name-put-together:", error.constructor.name);
}
export {};
