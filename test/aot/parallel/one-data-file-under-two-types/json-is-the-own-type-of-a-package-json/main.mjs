// Bun reads package.json as JSONC, and "json" is the type of a .json file: the import under that type is the file, and require() under a made name returns its value.
import manifest from "./package.json" with { type: "json" };
import { createRequire } from "node:module";
const required = createRequire(import.meta.url)(["./package", "json"].join("."));
console.log(Object.prototype.toString.call(required), required === manifest, required.name);
