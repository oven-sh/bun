import { minify } from "terser";
import { digest, packages, printDigest, read } from "./inputs.js";

digest((await minify(read(`${packages}/three/build/three.webgpu.js`), { module: true, sourceMap: true })).code);
printDigest();
