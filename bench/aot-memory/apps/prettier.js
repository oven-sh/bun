import estree from "prettier/plugins/estree";
import typescript from "prettier/plugins/typescript";
import { format } from "prettier/standalone";
import { sources } from "./sources.js";

for (const [path, text] of sources("node_modules/zod/src", ".ts")) {
  console.log(path, Bun.hash(await format(text, { parser: "typescript", plugins: [estree, typescript] })));
}
