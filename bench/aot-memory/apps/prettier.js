import estree from "prettier/plugins/estree";
import typescript from "prettier/plugins/typescript";
import { format } from "prettier/standalone";
import { isTraining, sources } from "./sources.js";

const directory = isTraining ? "api" : "node_modules/zod/src";
for (const [path, text] of sources(directory, ".ts")) {
  console.log(path, Bun.hash(await format(text, { parser: "typescript", plugins: [estree, typescript] })));
}
