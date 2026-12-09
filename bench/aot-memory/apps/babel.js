import { transform } from "@babel/standalone";
import { sources } from "./sources.js";

for (const [path, text] of sources("node_modules/three/src/renderers", ".js")) {
  const { code, map } = transform(text, { presets: [["env", { targets: "ie 11" }]], sourceMaps: true });
  console.log(path, Bun.hash(code), Bun.hash(map.mappings));
}
