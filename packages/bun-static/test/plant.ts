// Makes a copy of the compiler with changes in its source.

import { cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [PACKAGE, ROOT] = ["..", "../../.."].map(path => join(import.meta.dir, path));

export type Mistake = [file: string, right: RegExp, wrong: string];

/** Returns the copy's cli.ts. */
export function plant(directory: string, ...mistakes: Mistake[]) {
  const copy = join(directory, "packages/bun-static");
  mkdirSync(copy, { recursive: true });
  for (const name of ["src", "node_modules"]) symlinkSync(join(ROOT, name), join(directory, name));
  for (const name of readdirSync(PACKAGE).filter(name => !/^(test|bench|dist|tsconfig)/.test(name)))
    if (name === "node_modules") symlinkSync(join(PACKAGE, name), join(copy, name));
    else cpSync(join(PACKAGE, name), join(copy, name), { recursive: true });
  for (const [file, right, wrong] of mistakes) {
    const path = join(copy, "src/parts", file);
    const text = readFileSync(path, "utf8");
    if (!right.test(text)) throw new Error(`${file} no longer has ${right}`);
    writeFileSync(path, text.replace(right, wrong));
  }
  return join(copy, "cli.ts");
}
