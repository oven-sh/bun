import js from "@eslint/js";
import { Linter } from "eslint/universal";
import { sources } from "./sources.js";

const linter = new Linter();
for (const [path, text] of sources("node_modules/three/src/renderers", ".js")) {
  console.log(path, Bun.hash(JSON.stringify(linter.verify(text, [js.configs.recommended]))));
}
