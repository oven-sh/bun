// AOT takes the file that a computed name may find through the "imports" of a package.json, but does not always report that name.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Contents } from "../computed";
import { nearest } from "../loader";
import { resolveName } from "./graph";

/** The start of a name that goes on, or else a whole one that is not simply loaded. */
const SPELLED =
  /(?<=["'\x60])#[\w./@~-]*(?=(\$\{|["']\s*\+))|(?<=(?<!\b(?:from|import\(?|require\(|resolve\()\s*)["'\x60])#[\w./@~-]+(?=["'\x60])/g;
const targetsIn = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(targetsIn);

/** The names with "#" that a file may compute, of modules that AOT has. */
export function subpathsOf(path: string, contents: Contents): string[] {
  const manifest = nearest("package.json", path);
  if (!manifest.includes('"imports"') || !existsSync(path)) return [];
  const [names, starts]: string[][] = [[], []];
  for (const [text, goesOn] of readFileSync(path, "utf8").matchAll(SPELLED))
    // That alone starts a color or a selector.
    if (text !== "#") (goesOn ? starts : names).push(text);
  let home = dirname(path);
  while (home !== "/" && !existsSync(join(home, "package.json"))) home = dirname(home);
  for (const [key, value] of starts.length ? importsIn(manifest) : [])
    for (const target of targetsIn(value)) {
      const shape = RegExp(`^${join(home, target).split("*").map(RegExp.escape).join("(.+)")}$`);
      const parts = key.includes("*") ? contents.keys().flatMap(file => shape.exec(file)?.slice(1, 2) ?? []) : [""];
      for (const part of parts) {
        const name = key.split("*").join(part);
        if (starts.some(start => name.startsWith(start))) names.push(name);
      }
    }
  return [...new Set(names)].filter(name => {
    const file = resolveName(name, path);
    if (!file || !contents.has(file) || contents.data?.has(file) || mayBePartial(file, contents)) return false;
    return file === resolveName(name, path, true);
  });
}
/** Of data, a statement may only take some members, and the rest is not for the executable. */
const mayBePartial = (path: string, contents: Contents) =>
  !/\.[cm]?[jt]sx?$/.test(path) &&
  contents.values().some(list => list.some(({ file, kind }) => file === path && kind === "import-statement"));
function importsIn(manifest: string) {
  try {
    return Object.entries(JSON.parse(manifest).imports);
  } catch {
    return [];
  }
}
