import js from "@eslint/js";
import { Linter } from "eslint/universal";
import { isTraining, sources } from "./sources.js";

const linter = new Linter();
const directory = isTraining ? "node_modules/terser/lib" : "node_modules/three/src/renderers";
for (const [path, text] of sources(directory, ".js")) {
  console.log(path, Bun.hash(JSON.stringify(linter.verify(text, [js.configs.recommended]))));
}
