import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function paths(directory, extension) {
  return readdirSync(directory, { recursive: true })
    .filter(name => name.endsWith(extension) && !name.includes("tests/") && !name.includes("benchmarks/"))
    .sort()
    .map(name => join(directory, name));
}

export function* sources(directory, extension) {
  for (const path of paths(directory, extension)) yield [path, readFileSync(path, "utf8")];
}
