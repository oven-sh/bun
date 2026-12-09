import { transform } from "@babel/standalone";
import { isTraining, sources } from "./sources.js";

const directory = isTraining ? "node_modules/terser/lib" : "node_modules/three/src/renderers";
for (const [path, text] of sources(directory, ".js")) {
  const { code, map } = transform(text, { presets: [["env", { targets: "ie 11" }]], sourceMaps: true });
  console.log(path, Bun.hash(code), Bun.hash(map.mappings));
}
