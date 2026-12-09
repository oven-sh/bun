import { readFileSync } from "node:fs";
import { minify } from "terser";

const { code } = await minify(readFileSync("node_modules/three/build/three.webgpu.js", "utf8"), { module: true });
console.log(code.length, Bun.hash(code));
