import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
try {
  await import("./root.mjs");
} catch (error) {
  console.log("root", error.name, error.message);
}
await new Promise(resolve => setTimeout(resolve, 1));
try {
  require("./middle.mjs");
} catch (error) {
  console.log("middle again", error.name, error.message);
}
