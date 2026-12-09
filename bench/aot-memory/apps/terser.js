import { readFileSync } from "node:fs";
import { minify } from "terser";
import { isTraining } from "./sources.js";

const path = isTraining ? "node_modules/terser/dist/bundle.min.js" : "node_modules/three/build/three.webgpu.js";
const { code } = await minify(readFileSync(path, "utf8"), { module: true });
console.log(code.length, Bun.hash(code));
