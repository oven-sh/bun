// The bundler passes over the unused imports of a package without side effects, so it may enter a cycle at another module than Bun.
// Where a top level could tell, the files on Bun's way into the cycle have to count as having side effects.

import { existsSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import type { Contents } from "../computed";
import { nearest } from "../loader";
import { statementsOf } from "../parse";
import { children, isFunction } from "../scope";
import { unitsIn, unitsOf } from "./awaits";
import { loaderOf } from "./file";
import { reach, resolveName } from "./graph";
import { importsOf, postorder, type Module } from "./order";

const byManifest = new Map<string, boolean>();
const manifestOf = (path: string) => nearest("package.json", path);
const lacksEffects = (path: string) =>
  path.includes("/node_modules/") &&
  byManifest.getOrInsertComputed(manifestOf(path), text => /"sideEffects":\s*[f[]/.test(text));

/** The cycles among the files that may be passed over, and the imports of those files in both directions. */
export function cyclesIn(contents: Contents) {
  const importers = new Map(contents.keys().flatMap(path => (lacksEffects(path) ? [[path, [] as string[]]] : [])));
  const next = (path: string) => importsOf(contents, path).filter(file => importers.has(file));
  for (const path of importers.size ? contents.keys() : []) for (const to of next(path)) importers.get(to)!.push(path);
  const [left, cycles] = [new Set(postorder(importers.keys(), next).reverse()), [] as string[][]];
  for (const first of left) {
    const cycle = [...reach([first], path => importers.get(path)!.filter(other => left.has(other)))];
    for (const path of cycle) left.delete(path);
    if (cycle.length > 1) cycles.push(cycle);
  }
  return { cycles, importers, next };
}

const textOf = (path: string) =>
  /\.[cm]?[jt]sx?$/.test(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : "";
function importsAsWritten(path: string) {
  const isTyped = /tsx?$/.test(path);
  try {
    return new Bun.Transpiler({ loader: isTyped ? loaderOf(path) : "jsx", trimUnusedImports: isTyped })
      .scanImports(textOf(path))
      .flatMap(({ kind, path: name }) => (kind === "import-statement" && !isBuiltin(name) ? name : []));
  } catch {
    return [];
  }
}

/** The bundler does not list a file that only leads to others by "export *". */
export function withBarrels(contents: Contents) {
  const seen = new Set<string>();
  for (const from of contents.keys())
    for (const path of importsOf(contents, from)) {
      if (contents.has(path) || seen.has(path) || !existsSync(path)) continue;
      if ((seen.add(path), !lacksEffects(path) || !/\bexport\s*\*/.test(textOf(path)))) continue;
      const imports = importsAsWritten(path).map(name => ({ name, file: resolveName(name, path) ?? "" }));
      contents.set(
        path,
        imports.map(i => ({ ...i, kind: "import-statement", type: undefined })),
      );
    }
  return contents;
}

/** Tells the members of a cycle whose variables the top level of one may read. */
function readsIn(cycle: Module[]) {
  const [named, first] = [new Map<string, { words: string[]; of?: Module }[]>(), new Map<Module, string[]>()];
  for (const m of cycle) {
    const [statements, words] = [[...statementsOf(m.text)], first.getOrInsert(m, [])];
    const units = unitsIn(m.text, statements);
    for (const [k, { unit, value }] of [...unitsOf(statements)].entries()) {
      const isHoisted = !value || isFunction(unit) || unit.callee?.name === "__export";
      for (const name of units[k].names)
        named.getOrInsert(name, []).push({ ...units[k], of: isHoisted ? undefined : m });
      if (isHoisted) continue;
      for (let nodes = [value], n; (n = nodes.pop());)
        if (n.name) words.push(n.name);
        else if (units[k].acts || !isFunction(n))
          for (const child of children(n)) if (n.computed || child !== n.property) nodes.push(child);
    }
  }
  const found = new Map<Module, Module[]>();
  const unitsFor = (word: string) => named.get(word) ?? [];
  return (m: Module) =>
    found.getOrInsertComputed(m, () => {
      const words = reach(first.get(m)!, word => unitsFor(word).flatMap(unit => unit.words));
      return [...new Set([...words].flatMap(unitsFor).flatMap(unit => unit.of ?? []))];
    });
}

export function waysIntoCycles(contents: Contents, modules: Map<string, Module>, entry: string) {
  const [found, written, ways] = [cyclesIn(contents), new Map<string, string[]>(), new Set<string>()];
  // What a barrel in a cycle exports may be read before the barrel gets to it.
  const isBarrel = (path: string) =>
    !/ = (?!__esm\(|\(\) => \{\};|\{\};)|^(function|class) /m.test(modules.get(path)!.text);
  const cycles = found.cycles.map(cycle => [...reach(cycle, path => (isBarrel(path) ? found.next(path) : []))]);
  const above = reach(cycles.flat(), path => found.importers.get(path) ?? []);
  const manifests = new Set(above.values().map(manifestOf));
  const inBun = (path: string) =>
    written.getOrInsertComputed(path, () => {
      const known = contents.get(path)?.filter(i => i.kind === "import-statement" && contents.has(i.file)) ?? [];
      // It has not even resolved what a barrel only exports.
      const isWhole = contents.has(path) && (!lacksEffects(path) || known.length === importsOf(contents, path).length);
      const fileFor = (name: string) => known.find(i => i.name === name)?.file ?? resolveName(name, path) ?? [];
      const files = isWhole ? known.map(i => i.file) : importsAsWritten(path).flatMap(fileFor);
      return files.filter(file => file[0] === "/" && lacksEffects(file) && manifests.has(manifestOf(file)));
    });
  const inBundle = (path: string) =>
    modules.get(path)!.imports.flatMap(m => (above.has(m.path) && lacksEffects(m.path) ? m.path : []));
  const asked = new Set(
    contents.values().flatMap(list => list.flatMap(i => (i.kind === "import-statement" ? [] : i.file))),
  );
  const live = cycles.map(cycle => cycle.map(path => modules.get(path)!).filter(m => m.text));
  const reads = new Map<Module[], ReturnType<typeof readsIn>>();
  for (const root of live.some(cycle => cycle.length > 1) ? above : []) {
    if (lacksEffects(root) && root !== entry && !asked.has(root)) continue;
    const parents = new Map([[root, root]]);
    function* descend(path: string) {
      for (const file of inBun(path)) (parents.getOrInsert(file, path), yield file);
    }
    const [wanted, given] = [descend, inBundle].map(
      next => new Map(postorder([root], next).map((path, n) => [path, n])),
    );
    const overtakes = (m: Module, other: Module) =>
      wanted.get(m.path)! > wanted.get(other.path)! &&
      (m.wrapper || other.wrapper
        ? given.get(m.path)! < (given.get(other.path) ?? Infinity)
        : m.sections.at(-1)!.start < other.sections.at(-1)!.start);
    for (const cycle of live) {
      const order = cycle.filter(m => wanted.has(m.path)).sort((a, b) => wanted.get(a.path)! - wanted.get(b.path)!);
      if (!order.some((m, n) => n && overtakes(m, order[n - 1]))) continue;
      const readBy = reads.getOrInsertComputed(cycle, readsIn);
      if (!order.some(m => readBy(m).some(other => overtakes(m, other)))) continue;
      for (const path of reach(
        order.map(m => m.path),
        path => [parents.get(path)!],
      ))
        if (path !== root) ways.add(path);
    }
  }
  // The bundler would compile those without their tsconfig.json.
  const hasOptions = (path: string) =>
    (path.endsWith("x") || (path.endsWith("ts") && /\bclass\b/.test(textOf(path)))) && nearest("tsconfig.json", path);
  return ways.values().some(hasOptions) ? new Set<string>() : ways;
}
