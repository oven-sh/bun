// The import of leaf.mjs is under way when root.mjs is required. file.cjs runs while the graph of root.mjs is loaded and requires leaf.mjs, which awaits nothing.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const imported = import("./leaf.mjs").then(
  ({ leaf }) => console.log("imported", leaf),
  error => console.log("import failed:", error.message),
);
await null;
try {
  console.log("required", require("./root.mjs").root);
} catch (error) {
  console.log("threw:", error.message);
}
await imported;
try {
  console.log("imported", (await import("./root.mjs")).root);
} catch (error) {
  console.log("import failed:", error.message);
}
