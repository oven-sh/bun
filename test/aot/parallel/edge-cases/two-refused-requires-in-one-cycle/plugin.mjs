import "./awaits.mjs";
import { createRequire } from "node:module";
try {
  createRequire(import.meta.url)("./app.mjs");
} catch {
  console.log("plugin refused");
}
