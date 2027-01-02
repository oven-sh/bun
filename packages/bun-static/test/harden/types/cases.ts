// Prints cases, one to a line: bun cases.ts <generator> <seed> <count> [sloppy]. Some are found by running code, which may hang.

import { writeSync } from "node:fs";
import { randomOf } from "./program";

const [generator, seed, count, isSloppy] = process.argv.slice(2);
const random = randomOf(+seed);
const generate = (await import(`./${generator === "cycles" ? "kernels" : generator}`))[generator.slice(0, -1)];
const transpiler = new Bun.Transpiler({ loader: "js", target: "bun", inline: true, minify: { syntax: true } } as never);
for (let left = +count; left > 0;) {
  const text = await generate(random, !!isSloppy);
  if (text === null) break;
  // That has the prelude compiled twice.
  if (!text || (+seed % 32 && /delete .*stack/.test(text))) continue;
  const script = text.replace(/^import .*/, "").replaceAll("§", "0");
  try {
    if (!text.includes("using ")) new Function((isSloppy ? "" : "'use strict';") + transpiler.transformSync(script));
    new Function(`"use strict"; ${script}`);
    (writeSync(1, JSON.stringify(text) + "\n"), left--);
  } catch (error) {
    if (process.env.VERBOSE) console.error(`${error}\n${text}`);
  }
}
process.exit();
