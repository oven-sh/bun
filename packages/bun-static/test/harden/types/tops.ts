// Probes as the bodies of modules. There, variables are global, classes are made once, and the build runs what it can.

import { probe } from "./probes";
import type { Random } from "./program";

export async function top(random: Random, isSloppy: boolean) {
  const [, body] = /^function run§\(\) \{\n([^]*)\}\s*$/.exec(await probe(random, isSloppy)) ?? [];
  if (!body || body.includes("arguments")) return;
  const text = body.replace(/\b[ohr]\d+\b/g, "$&_§");
  const names = new Set(text.match(/\b[ohr]\d+_§/g));
  return `var ${[...names, "init§"]} = __esm(() => {\n${text.replace(/^let [hr]\d.*\n|^const (?=o\d)/gm, "")}});\nfunction run§() { init§(); }`;
}
