import js from "@eslint/js";
import { Linter } from "eslint/universal";
import { digest, filesOf, printDigest, read } from "./inputs.js";

const linter = new Linter();
for (const file of filesOf("three/src", /\.js$/).slice(0, 600))
  digest(JSON.stringify(linter.verify(read(file), [js.configs.recommended])));
printDigest();
