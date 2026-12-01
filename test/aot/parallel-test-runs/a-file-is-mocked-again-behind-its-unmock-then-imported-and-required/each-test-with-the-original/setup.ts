import { createRequire } from "node:module";
console.log("preload", createRequire(import.meta.url)("./depot.cjs").stock());
export {};
