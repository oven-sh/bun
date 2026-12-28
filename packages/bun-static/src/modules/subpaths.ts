// AOT takes the file that a computed name may find in a package or through the "imports" of a package.json, but does not always report that name.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Contents } from "../computed";
import { nearest, packageOf } from "../loader";
import { isOfBun, reach, resolveName } from "./graph";

/** The start of a name that goes on, or else a whole one that is not simply loaded. */
const SPELLED =
  /(?<=["'\x60])#[\w./@~-]*(?=(\$\{|["']\s*\+))|(?<=(?<!\b(?:from|import\(?|require\(|resolve\()\s*)["'\x60])#[\w./@~-]+(?=["'\x60])/g;
const targetsIn = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(targetsIn);

/** The names that a file may compute or be given, of modules that AOT has. Only a package gets paths. */
export function bareNamesOf(path: string, contents: Contents, isRequired: boolean) {
  const unnamed = unnamedIn(contents);
  // The entry is one.
  const words = unnamed.size > 1 && existsSync(path) ? readFileSync(path, "utf8").match(PACKAGE) : [];
  const packages = [...new Set(words)].filter(name => unnamed.has(resolveName(name, path, isRequired)!));
  return [
    ...new Set([...subpathsOf(path, contents), ...packages, ...namesFromCallers(path, contents, isRequired)]),
  ].filter(name => {
    const file = resolveName(name, path, isRequired);
    if (!file || !contents.has(file)) return false;
    return isFollowedData(file, contents) || (!contents.data?.has(file) && !mayBePartial(file, contents));
  });
}
/** Such as "driver/package.json". AOT has all of it. */
export const isFollowedData = (file: string, contents?: Contents) =>
  !!contents?.followed?.has(file) && file.endsWith(".json") && !!packageOf(file);
const PACKAGE = /(?<=["'\x60])[\w@][\w./-]{0,200}(?=["'\x60])/g;
const allUnnamed = new WeakMap<Contents, Set<string>>();
const unnamedIn = (contents: Contents) =>
  allUnnamed.getOrInsertComputed(contents, () => {
    const named = new Set(contents.values().flatMap(list => list.map(({ file }) => file)));
    return new Set(contents.keys().filter(file => !named.has(file) && !contents.data?.has(file)));
  });

/** A constant argument that is not simply loaded. */
const ARGUMENT = /["'\x60](?<=(?:,|(?<!\b(?:import|require|resolve))\()\s*.)([\w@.][\w./-]{0,200})["'\x60]\s*[,)]/g;
const indexes = new WeakMap<Contents, { importers: Map<string, string[]>; words: Map<string, Set<string>> }>();
/** The constant arguments in the files that lead to that one. */
function* argumentsAbove(path: string, contents: Contents) {
  const { importers, words } = indexes.getOrInsertComputed(contents, () => {
    const importers = new Map<string, string[]>();
    for (const [from, list] of contents) for (const { file } of list) importers.getOrInsert(file, []).push(from);
    return { importers, words: new Map() };
  });
  const read = (file: string) =>
    new Set(
      existsSync(file)
        ? readFileSync(file, "utf8")
            .matchAll(ARGUMENT)
            .map(match => match[1])
        : [],
    );
  const direct = new Set(importers.get(path));
  for (const caller of reach(direct, file => importers.get(file) ?? []))
    for (const name of words.getOrInsertComputed(caller, read)) yield { caller, name, isDirect: direct.has(caller) };
}
const packageNamed = (name: string) => /^(@[^/]*\/)?[^/]*/.exec(name)![0];

/** AOT follows a name into the function that loads it, as in tryRequire("driver"), and only reports the file. */
function namesFromCallers(path: string, contents: Contents, isRequired: boolean) {
  const { unreached = new Set(), scripts = new Set(), followed = new Set() } = contents;
  const wanted = unreached.union(followed);
  const [own, packages, names] = [packageOf(path), new Set(wanted.values().map(packageOf)), new Set<string>()];
  for (const { caller, name, isDirect } of argumentsAbove(path, contents)) {
    const isPath = name[0] === ".";
    // A word may only happen to name what the program has anyway, and an ES module would lose its tree shaking.
    const mayBeLoaded = isDirect && !isPath && ![own, packageOf(caller)].includes(packageNamed(name));
    if (!mayBeLoaded && !(isPath ? own && packages.has(own) : packages.has(packageNamed(name)))) continue;
    const file = resolveName(name, path, isRequired)!;
    if (wanted.has(file) || (mayBeLoaded && scripts.has(file))) names.add(name);
  }
  return names;
}
/** Whether a file that leads to that one passes the name of a dependency. If the bundle has that, only an importer counts. */
export const mayBeGivenPackage = (path: string, bundled: Contents) =>
  argumentsAbove(path, bundled).some(({ caller, name, isDirect }) => {
    if (name[0] === "." || !nearest("package.json", caller).includes('"' + packageNamed(name) + '":') || isOfBun(name))
      return false;
    const files = [true, false].flatMap(isRequired => resolveName(name, path, isRequired) ?? []);
    return files.length > 0 && (isDirect || !files.some(file => bundled.has(file)));
  });

function subpathsOf(path: string, contents: Contents): string[] {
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
  return names;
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
