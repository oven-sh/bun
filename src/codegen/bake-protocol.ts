// The message ids of the dev server (src/runtime/bake/dev_server/protocol.rs), for the runtime that talks to it.
import { readFileSync } from "node:fs";
import { readOptions, writeOutputs } from "./generator.ts";

const { input, output } = readOptions({ input: "path", output: "path" });
const rust = readFileSync(input, "utf-8");

let text = "/** Generated from dev_server/protocol.rs */\n";
for (const name of ["IncomingMessageId", "MessageId"]) {
  const start = new RegExp(`\\npub(?:\\([^)]*\\))? enum ${name} \\{`).exec(rust);
  if (start === null) throw new Error(`enum ${name} not found in ${input}`);
  const bodyStart = start.index + start[0].length;
  let values = "";
  for (const m of rust.slice(bodyStart, rust.indexOf("\n}", bodyStart)).matchAll(/^\s*(\w+)\s*=\s*b'(.)'\s*,?/gm)) {
    const snake = m[1].replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    values += `\n  ${snake} = ${m[2].charCodeAt(0)},`;
  }
  if (!values) throw new Error(`no variants extracted from enum ${name}`);
  text += `export const enum ${name} {${values}\n}\n`;
}
writeOutputs(new Map([[output, text]]));
