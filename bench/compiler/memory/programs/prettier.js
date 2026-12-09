import * as estree from "prettier/plugins/estree";
import * as typescript from "prettier/plugins/typescript";
import { format } from "prettier/standalone";
import { digest, filesOf, printDigest, read } from "./inputs.js";

for (const file of [...filesOf("rxjs/src", /\.ts$/), ...filesOf("zod/src/v4/core", /^[^/]*\.ts$/)])
  digest(await format(read(file), { parser: "typescript", plugins: [estree, typescript] }));
printDigest();
