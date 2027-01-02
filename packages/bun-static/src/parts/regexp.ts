// The prelude's compiler of patterns and its encoding of BigInts, for use during the build. bootstrap.ts replaces this file.

import { readFileSync } from "node:fs";
import { ownFile } from "../home";

export function textOfLoader() {
  const read = (name: string) => readFileSync(ownFile("../runtime", name), "utf8");
  const text =
    read("regexp.js").split("const knownPatterns")[0] +
    /^function digitValue[^]*?^\}/m.exec(read("prelude.js")) +
    /^function wordsOfBigInt[^]*?^\}/m.exec(read("bigint.js"));
  return `function (__native, __casePairs, __open) {"use strict";${text};return { Pattern, runOf, rangesFromHost, wordsOfBigInt } }`;
}
export const loader = () => Function(`return ${textOfLoader()}`)();
