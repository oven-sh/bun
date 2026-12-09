"use dough";
// Only for executables to work on host/js with: if there is a link named `host` to engine/host beside it, the modules are read from there.
import { isPreserved, pathOfProgram, whenResumed } from "dough";
import { existsSync, readFileSync } from "node:fs";
import { isForAll } from "../index.ts";
import { beforeInstalling, readSourceWith } from "./sources.ts";
import { dirname } from "./system.ts";

function look(): void {
  const host = dirname(pathOfProgram()) + "/host/";
  for (const list of ["sources.ts", "bun-sources.ts"]) {
    const files = new Map<string, string>();
    for (const line of existsSync(host + list) ? readFileSync(host + list, "utf8").split("\n") : []) {
      const parts = line.split('"');
      if (parts.length < 3) continue;
      if (line.startsWith("import ")) files.set(line.split(" ")[1], host + parts[1]);
      const file = files.get(parts[2].slice(2, -2));
      if (file !== undefined) readSourceWith(parts[1], () => readFileSync(file, "utf8"));
    }
  }
}

if (isForAll) beforeInstalling.push(look);
else if (isPreserved()) whenResumed(look);
else look();
