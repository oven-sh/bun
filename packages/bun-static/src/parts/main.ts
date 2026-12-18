// The entry of the compiler that bootstrap.ts builds. It leaves out the bundler and inference.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileBundle, makeExecutable } from "../compile";
import { HOME } from "../home";
import { textOfError } from "../tools";

// The input only ends if the command is killed. This must not replace the output of a later one.
Bun.stdin.text().then(() => (rmSync(HOME.executables!, { recursive: true }), process.exit(1)));
const [entry, options] = JSON.parse(readFileSync(join(HOME.executables!, "order"), "utf8"));
const report = await makeExecutable(entry, options, compileBundle).then(
  ({ inParts, reason, workers, forked, caveats, summary }) => ({ inParts, reason, workers, forked, caveats, summary }),
  error => ({ error: textOfError(error) }),
);
writeFileSync(join(HOME.executables!, "report"), JSON.stringify(report));
process.exit();
