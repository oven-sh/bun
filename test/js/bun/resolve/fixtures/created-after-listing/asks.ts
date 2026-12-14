// Resolves the same names again and again, and between that does what is named. The test counts what a debug build
// logs when the resolver asks the disk.
// Usage: bun asks.ts <empty directory> <name>
import { appendFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = realpathSync(process.argv[2]);
const dir = join(root, "dir");
mkdirSync(join(dir, "node_modules/pkg"), { recursive: true });
mkdirSync(join(root, "elsewhere"));
writeFileSync(join(dir, "node_modules/pkg/index.js"), "");
writeFileSync(join(dir, "exact.js"), "");
writeFileSync(join(dir, "rewritten.ts"), "");
writeFileSync(join(dir, "implicit.ts"), "");
writeFileSync(join(dir, "created.ts"), "");
writeFileSync(join(root, "log"), "");

const phases: Record<string, () => void> = {
  "nothing is created": () => {},
  "an existing file is appended to": () => appendFileSync(join(root, "log"), "line\n"),
  "a child process exits": () => void Bun.spawnSync({ cmd: [process.execPath, "--version"] }),
  "a file of the same name is created in another directory": () =>
    writeFileSync(join(root, "elsewhere/rewritten.js"), ""),
  "a file of the same name is removed in another directory": () => {
    writeFileSync(join(root, "elsewhere/exact.js"), "");
    rmSync(join(root, "elsewhere/exact.js"));
  },
  "the file is created": () => writeFileSync(join(dir, "created.js"), ""),
};

let found = 0;
for (let round = 0; round < 4; round++) {
  // The first round has the directories listed.
  if (round > 0) phases[process.argv[3]]();
  // The second time the resolver knows what the disk said.
  for (let time = 0; time < 2; time++) {
    for (const specifier of ["./rewritten.js", "./implicit", "./exact.js", "pkg", "./created.js", "./missing.js"]) {
      try {
        Bun.resolveSync(specifier, dir);
        found++;
      } catch {}
    }
  }
}
console.log("found", found);
