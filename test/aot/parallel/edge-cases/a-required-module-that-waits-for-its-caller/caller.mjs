import "./awaits.mjs";
import { createRequire } from "node:module";
try {
  createRequire(import.meta.url)("./required.mjs");
} catch (error) {
  console.log(error.code);
}
