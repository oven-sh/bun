// Builds one program for each line of its input. A compiler that has warmed up takes a third of the time.

import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { EMBEDDED, flatten } from "../../../src/bundle";
import { compile } from "../../../src/compile";
import { parse } from "../../../src/parse";
import { awaits, children, isFunction, type Node } from "../../../src/scope";
import { applyEdits, resolveAlone, type Edit } from "../../../src/sloppy";

/** Only the front end: a script for plain Bun that does about what the executable would. */
async function front(entry: string, outfile: string, without: string[]) {
  const { source } = await flatten(entry, true, { script: EMBEDDED + basename(entry), without }, {});
  const [program, edits] = [resolveAlone(parse(source)), [] as Edit[]];
  const hasSloppy = source.includes('"use sloppy"');
  (function visit(n: Node) {
    if (n.meta?.name === "import") edits.push([n.start, n.end, "__importMeta"]);
    if (
      hasSloppy &&
      isFunction(n) &&
      !n.expression &&
      !n.fn.isSloppy &&
      n.params.every((p: Node) => p.name) &&
      !source.slice(n.start, n.end).includes('"use sloppy"')
    )
      edits.push([n.body.start + 1, n.body.start + 1, '"use strict";']);
    children(n).forEach(visit);
  })(program);
  const text = `(${awaits(program) ? "async " : ""}function () { ${hasSloppy ? "" : '"use strict";'}\n${applyEdits(source, edits)}\n})()`;
  const head =
    "Object.assign(globalThis, { __importMeta: import.meta, require: import.meta.require, __module: import.meta.require, __later: f => f() });";
  writeFileSync(outfile, `#!${process.execPath} --no-install\n${head}\n(0, eval)(${JSON.stringify(text)});`, {
    mode: 0o755,
  });
  return "front";
}

const [string, boolean] = [{ type: "string" }, { type: "boolean" }] as const;
const options = {
  without: string,
  record: string,
  profile: string,
  check: boolean,
  sealed: boolean,
  "no-bundle": boolean,
  front: boolean,
};
for await (const line of console) {
  if (!line) break;
  const [cwd, entry, outfile, ...args] = JSON.parse(line);
  const { values } = parseArgs({ args, options });
  const without = values.without?.split(",") ?? [];
  let [stdout, stderr, code] = ["", "", 0];
  try {
    process.chdir(cwd);
    if (values.front) stdout = await front(entry, outfile, without);
    else {
      const { inParts, reason } = await compile(entry, {
        ...values,
        outfile,
        without,
        noBundle: values["no-bundle"],
        inlinesFiles: true,
      });
      stdout = inParts !== undefined ? "in parts" : reason ? `are dynamic: ${reason}` : "";
    }
  } catch (error: any) {
    [stderr, code] = [`${error}\n${error?.stack?.match(/^ +at .*/gm)?.join("\n")}`, 1];
  }
  process.chdir("/");
  process.send!({ stdout, stderr, code, memory: process.memoryUsage.rss() });
}
