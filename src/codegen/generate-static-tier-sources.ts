// A hash of the files whose layouts and numbers packages/bun-static compiles into a program. Its src/checkout.ts takes the same one.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readOptions, writeOutputs } from "./generator.ts";

const { output, list } = readOptions({ output: "path", list: "path" });

const hash = createHash("sha1");
for (const path of readFileSync(list, "utf8").split("\n").sort()) hash.update(readFileSync(path));
writeOutputs(new Map([[output, `#define STATIC_TIER_SOURCES "${hash.digest("hex")}"\n`]]));
