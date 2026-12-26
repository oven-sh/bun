// The first import of a built-in module copies its members, with what has been put in their place by then. A bundle imports all at its start.

import { isBuiltin } from "node:module";
import type { Contents } from "../computed";
import { reach } from "./graph";
import { sectionsOf } from "./sections";

const REQUIRED = /require\("(?:node:)?([\w/]+)"\)/g;
const plain = (name: string) => name.replace(/^node:/, "");

/** The functions of those modules that a file seems to replace. A first parameter counts if it is called like the module. */
export function* patchesIn(text: string, modules: Set<string>, withImports = false) {
  for (const module of modules) {
    if (!text.includes(module) || !isBuiltin(`node:${module}`) || /^(process|console|module)$/.test(module)) continue;
    const id = `"(?:node:)?${module}"`;
    const call = `(?:_*require\\(${id}\\)${withImports ? `|\\(await import\\(${id}\\)\\)\\.default` : ""})`;
    const imports = `|import ([\\w$]+)[^;"]* from ${id}|default: ([\\w$]+)[^{}]*\\} = await import\\(${id}`;
    const variables = text
      .matchAll(RegExp(` = (?<=([\\w$]+) = )${call}[,;]${withImports ? imports : ""}`, "g"))
      .map(([, a, b, c]) => RegExp.escape(a ?? b ?? c));
    const parameters =
      text.match(RegExp(`(?<=\\()${module}\\d*(?=[\\w, ]*\\) (=>|\\{))(?<!(if|while) \\(\\w+)`, "g")) ?? [];
    const holder = `(?<![\\w$.])(?:${[call, ...new Set([...variables, ...parameters])].join("|")})`;
    const stores = RegExp(`${holder}(?:\\.(\\w+) = |, "(\\w+)", |\\[[\\w$]+\\] = )`, "g");
    const keys = new Set(text.matchAll(stores).map(([, key, quoted]) => key ?? quoted ?? ""));
    if (keys.delete("")) for (const [, word] of text.matchAll(/"(\w+)"/g)) keys.add(word);
    // "sqlite" needs the prefix, and "ws" cannot be loaded with it.
    const specifier = isBuiltin(module) ? module : `node:${module}`;
    for (const key of keys)
      if (typeof Object.getOwnPropertyDescriptor(require(specifier), key)?.value === "function") yield [module, key];
  }
}

/** Unless it is asked to, that package leaves the module itself nearly alone. */
export const patchesCopy = (path: string) => path.includes("/graceful-fs/");

/** Whether a file may take a member that is replaced from an import() of its module. Outside of parts, that gives the latest. */
export function importsPatched(source: string, metafile: Bun.BuildMetafile) {
  const modules = new Set(source.matchAll(/\bimport\("(?:node:)?([\w/]+)"\)/g).map(([, name]) => name));
  if (!modules.size || source.includes("syncBuiltinESMExports")) return false;
  const texts = Array.from(
    Map.groupBy(sectionsOf(source, metafile), ({ path }) => path),
    ([path, all]) => (patchesCopy(path) ? "" : all.map(({ start, end }) => source.slice(start, end)).join("")),
  );
  const takes = ([module, key]: string[]) =>
    texts.some(text => text.includes(key) && RegExp(`import\\("(node:)?${module}"`).test(text));
  return texts.some(text => patchesIn(text, modules, true).some(takes));
}

/** The files that run before any of the importers of a module is loaded, if at all. `next` follows statements, then `require` too, then all. */
export function filesBefore<T>(importers: T[], entry: T, next: (file: T, kinds: 1 | 2 | 3) => T[]) {
  const parents = new Map<T, T[]>();
  for (const file of reach([entry], file => next(file, 3)))
    for (const other of next(file, 1)) parents.getOrInsert(other, []).push(file);
  const later = reach(importers, file => parents.get(file) ?? []);
  if (later.has(entry)) return new Set<T>();
  const without = (kinds: 2 | 3) => reach([entry], file => next(file, kinds).filter(other => !later.has(other)));
  return without(3)
    .difference(reach(later, file => next(file, 2)))
    .union(without(2));
}
const KINDS = ["import-statement", "require-call", "dynamic-import"];

/** Those that a bundle imports by name. Unless the first import `isLate`, it races with the patch in Bun. */
export function unseenPatches(source: string, metafile: Bun.BuildMetafile, contents: Contents, entry: string) {
  const importsOf = (path: string) => contents.get(path)?.filter(({ kind }) => kind === "import-statement") ?? [];
  const named = new Map<string, string[]>();
  for (const [, list, module] of source.matchAll(/\nimport (?:[\w$]+, )?\{([^}]*)\} from "(.*)"/g))
    named.getOrInsert(plain(module), []).push(...list.split(",").map(name => name.trim().split(" ")[0]));
  for (const { name } of importsOf(entry)) named.delete(plain(name));
  if (!named.size || source.includes("syncBuiltinESMExports")) return [];
  const modules = new Set(source.matchAll(REQUIRED).map(([, name]) => name)).intersection(named);
  const eager = reach([entry], path => importsOf(path).map(({ file }) => file));
  const early = new Set([...eager].flatMap(importsOf).map(({ name }) => plain(name)));
  const loaded = reach(
    [entry],
    path => contents.get(path)?.flatMap(i => (i.kind === "dynamic-import" ? [] : i.file)) ?? [],
  );
  const known = new Map<string, Set<string>>();
  const before = (module: string) =>
    filesBefore(
      [...contents.keys().filter(path => importsOf(path).some(({ name }) => plain(name) === module))],
      entry,
      (path, kinds) => contents.get(path)?.flatMap(i => (KINDS.slice(0, kinds).includes(i.kind) ? i.file : [])) ?? [],
    );
  const mayPrecede = (path: string, module: string) =>
    (early.has(module) ? loaded : known.getOrInsertComputed(module, before)).has(path);
  const counts = (path: string) => !patchesCopy(path) || source.includes(".gracefulify(");
  return (modules.size ? sectionsOf(source, metafile) : [])
    .filter(({ path }) => counts(path))
    .flatMap(({ path, start, end }) =>
      [...patchesIn(source.slice(start, end), modules)]
        .filter(([module, key]) => named.get(module)!.includes(key) && mayPrecede(path, module))
        .map(([module, key]) => ({ path, name: `${module}.${key}`, isLate: !early.has(module) })),
    );
}
