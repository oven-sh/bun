/** `copy-files.ts <from> <to>`: the text files of a directory. One that is the same already keeps its mtime. */

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeIfChanged } from "./fs.ts";

const [from, to] = process.argv.slice(2) as [string, string];
mkdirSync(to, { recursive: true });
for (const entry of readdirSync(from, { withFileTypes: true })) {
  if (entry.isFile()) writeIfChanged(join(to, entry.name), readFileSync(join(from, entry.name), "utf8"));
}
