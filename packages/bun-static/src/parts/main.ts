// The entry of the compiler that bootstrap.ts builds. It leaves out the bundler and inference.

import { deserialize } from "bun:jsc";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileBundle, compilePacked, makeExecutable } from "../compile";
import { HOME } from "../home";
import { textOfError } from "../tools";

// The input only ends if the command is killed. This must not replace the output of a later one.
Bun.stdin.text().then(() => (rmSync(HOME.temporary!, { recursive: true, force: true }), process.exit(1)));
const [entry, options] = JSON.parse(readFileSync(join(HOME.temporary!, "order"), "utf8"));
const fromPacked: typeof compileBundle = (_entry, _signatures, options) => {
  const path = join(HOME.temporary!, "bundle");
  const packed = deserialize(readFileSync(path));
  rmSync(path);
  return compilePacked(packed, options);
};
const report = await makeExecutable(entry, options, options.noBundle ? compileBundle : fromPacked).then(
  ({ inParts, foreseen, reason, workers, hasStaticWorkers, forked, caveats, summary }) => ({
    inParts,
    foreseen,
    reason,
    workers,
    hasStaticWorkers,
    forked,
    caveats,
    summary,
  }),
  error => ({ error: textOfError(error) }),
);
writeFileSync(join(HOME.temporary!, "report"), JSON.stringify(report));
process.exit();
