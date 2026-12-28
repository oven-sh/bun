// Finds the imported data that only a branch for development reads. This is for a warning, and changes no code.
// AOT tells which files a program may load. So it is asked about a copy in which each use of data loads an empty file.

import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentsByAOT, type Contents } from "../computed";
import { MACROS } from "../home";
import { exportsOf } from "../loader";
import { statementsOf } from "../parse";
import { children, type Node } from "../scope";
import { applyEdits, resolveAlone, type Edit } from "../sloppy";
import { define, IMPORTS_MACRO, loaderFor, loaderOf, transpile, UNDECIDED, WITH_MODE } from "./file";
import { keysBehind } from "./unread";

const MAX_PARSED = 1_000_000;
/** Those of decorators, which AOT would not find. */
const HELPERS = /^import \{[^}]*\} from "bun:wrap";/m;

/** `mark` gives the code for a use of those keys of a file, or of all of it. */
function withMarks(source: string, data: Map<string, string>, mark: (file: string, keys: string[]) => string) {
  const [statements, imported, edits] = [[...statementsOf(source)], new Map<string, string[]>(), [] as Edit[]];
  let exported = "";
  for (const s of statements) {
    const file = data.get(s.source?.value);
    if (!file) continue;
    if (s.type !== "ImportDeclaration") exported += `${mark(file, [])};`;
    else
      for (const { type, local, imported: id } of s.specifiers)
        imported.set(local.name, type.includes("Namespace") ? [file] : [file, id?.name ?? id?.value ?? "default"]);
  }
  function visit(n: Node) {
    if (n.isUse && !n.v && imported.has(n.name)) {
      const [file, ...keys] = imported.get(n.name)!.concat(keysBehind(n));
      const load = mark(file, keys.slice(+(keys[0] === "default")));
      edits.push([n.start, n.end, `${n.parent.shorthand ? `${n.name}: ` : ""}(${load}, ${n.name})`]);
    }
    for (const child of n.shorthand ? [n.value] : children(n)) visit(child);
  }
  for (const s of statements.filter(s => !s.source)) {
    for (const [, local] of exportsOf(s)) if (imported.has(local)) exported += `${mark(imported.get(local)![0], [])};`;
    if (!s.specifiers?.length) visit(resolveAlone(s));
  }
  return applyEdits(source, edits) + exported;
}

/** What the build leaves of a file. The bundler keeps some code that the linker does not, as behind a `return`. */
async function fold(text: string, path: string, isLinked: boolean) {
  if (isLinked) return transpile(path, text, { loader: "js", target: "bun", inline: true, define }).text;
  const { outputs } = await Bun.build({
    entrypoints: [path],
    files: { [path]: text },
    external: ["*"],
    target: "bun",
    env: "disable",
    define,
    ...WITH_MODE,
  });
  return outputs[0].text();
}

/** `own` has the program's own files that the bundle has, and `contents` is what AOT would take. */
export async function dataForDevelopment(entries: string[], own: Set<string>, contents: Contents, isLinked: boolean) {
  const loaded = new Set(
    contents.values().flatMap(list => list.flatMap(i => (i.kind === "import-statement" ? [] : i.file))),
  );
  const isData = ({ file, type }: { file: string; type?: string }) =>
    own.has(file) && !loaded.has(file) && /^(json[5c]?|toml|yaml|text|file)$/.test(loaderFor(file, type));
  const importers = [...contents].filter(([, list]) => list.some(isData));
  if (!importers.length) return [];
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "bun-static-")));
  /** By the file and the keys, with a NUL behind each. */
  const marks = new Map<string, string>();
  const mark = (file: string, keys: string[]) =>
    `import(${JSON.stringify(marks.getOrInsert([file, ...keys, ""].join("\0"), join(directory, `${marks.size}.use.mjs`)))})`;
  try {
    const [texts, left] = [new Map<string, string>(), new Set<string>()];
    for (const [path, list] of importers) {
      const original = readFileSync(path, "utf8");
      if (original.length > MAX_PARSED || IMPORTS_MACRO.test(original)) return [];
      const loader = loaderOf(path) === "js" ? "jsx" : loaderOf(path);
      // Parameters may have decorators.
      const tsconfig = { compilerOptions: { experimentalDecorators: true } };
      const options = {
        loader,
        target: "bun",
        define: UNDECIDED,
        tsconfig,
        trimUnusedImports: loader !== "jsx",
        logLevel: "error",
        ...MACROS,
      };
      const source = new Bun.Transpiler(options as Bun.TranspilerOptions).transformSync(original).replace(HELPERS, "");
      const text = withMarks(source, new Map(list.filter(isData).map(i => [i.name, i.file])), mark);
      texts.set(path, text);
      const folded = await fold(text, join(directory, "folded.js"), isLinked);
      for (const [name] of folded.matchAll(/\/\d+\.use\.mjs/g)) left.add(directory + name);
    }
    if (!left.size) return [];
    for (const path of marks.values()) writeFileSync(path, "");
    const needed = await contentsByAOT(entries, {}, texts);
    if (!needed) return [];
    const read = [...marks].flatMap(([use, path]) => (needed.has(path) ? use : []));
    const unread = [...marks].filter(([use, path]) => left.has(path) && !read.some(other => use.startsWith(other)));
    const possible = unread.length ? await contentsByAOT(entries, UNDECIDED, texts) : undefined;
    return [...new Set(unread.flatMap(([use, path]) => (possible?.has(path) ? use.split("\0")[0] : [])))].sort();
  } catch {
    // A warning is no reason for a build to fail.
    return [];
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
