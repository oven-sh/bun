// When code reads a re-export that a TypeScript file does not have as a value, `bun build` asks that file whether it
// has the name as a type, or in another form that leaves no value. Here TypeScript's own tests are the files, and
// TypeScript says which names each one exports.
import { expect, test } from "bun:test";
import { isASAN, isDebug, tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { readBundle } from "../cli/format/bundle";

const cases = "tsc/testdata/tests/cases/";
// A debug build is 10 to 100 times slower, so it takes a sample. It is always the same sample.
const every = Number(process.env.BUN_TEST_ERASED_EXPORTS_EVERY ?? (isDebug || isASAN ? 250 : 6));

const extension = (name: string) => /(\.d\.ts|\.d\.mts|\.d\.cts|\.tsx|\.mts|\.cts|\.ts)$/.exec(name)?.[1];

/** The files of one of TypeScript's tests, which `// @filename:` lines tell apart. */
function filesOf(path: string, text: string) {
  const files: { name: string; lines: string[] }[] = [];
  const head: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = /^\/\/\s*@filename\s*:\s*(\S+)\s*$/i.exec(line)?.[1];
    if (name) files.push({ name, lines: [] });
    else (files.at(-1)?.lines ?? head).push(line);
  }
  if (files.length === 0) files.push({ name: path.slice(path.lastIndexOf("/") + 1), lines: head });
  return files
    .map((file, index) => ({ ext: extension(file.name)!, name: `/${index}/lib`, text: file.lines.join("\n") }))
    .filter(file => file.ext);
}

/** The names that TypeScript says each file exports. A file is left out if it is a script or does not parse. */
function exportsOf(files: ReturnType<typeof filesOf>) {
  const byName = new Map(files.map(file => [file.name + file.ext, file]));
  const program = ts.createProgram({
    rootNames: [...byName.keys()],
    options: {
      noResolve: true,
      noLib: true,
      types: [],
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
      experimentalDecorators: true,
    },
    host: {
      getSourceFile: (name, version) => {
        const file = byName.get(name);
        return file && ts.createSourceFile(name, file.text, version, true);
      },
      getDefaultLibFileName: () => "/lib.d.ts",
      writeFile: () => {},
      getCurrentDirectory: () => "/",
      getCanonicalFileName: name => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
      fileExists: name => byName.has(name),
      readFile: name => byName.get(name)?.text,
    },
  });
  const checker = program.getTypeChecker();
  const isInModuleNamedByPath = (node: ts.Node): boolean =>
    !!node && ((ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) || isInModuleNamedByPath(node.parent));
  const modules: { file: (typeof files)[number]; names: string[] }[] = [];
  for (const [name, file] of byName) {
    const source = program.getSourceFile(name) as
      (ts.SourceFile & { symbol?: ts.Symbol; parseDiagnostics: unknown[] }) | undefined;
    // TypeScript's name for an identifier that is written with `\u{..}` lacks the character after the escape.
    if (!source?.symbol || source.parseDiagnostics.length > 0 || /\\u/.test(file.text)) continue;
    const names = checker
      .getExportsOfModule(source.symbol)
      // `declare module "x" { .. }` of another file of the test adds to what `export * from "x"` gives here. That is not this file's.
      .filter(symbol => !symbol.declarations?.every(isInModuleNamedByPath))
      .map(symbol => symbol.getName())
      .filter(name => name !== "export=" && name !== "prototype");
    if (names.length > 0) modules.push({ file, names });
  }
  return modules;
}

// TypeScript's tests that have a file with an export.
const bundle = readBundle(join(import.meta.dir, "../cli/check/typescript-go/bundle.zst"));
const paths = [...bundle]
  .filter(([path, bytes]) => path.startsWith(cases) && extension(path) && bytes.includes("export "))
  .map(([path]) => path)
  .sort();

test("a name that TypeScript says a file exports is never a missing export of it", async () => {
  using dir = tempDir("erased-exports", { "stub.cjs": "module.exports = {};\n" });
  const root = String(dir);
  const notThere = "notExportedByAnyOfThem";

  /** The names of `file` that `bun build` reports as missing, or `undefined` if Bun's parser refuses the file. */
  async function missingExports(directory: string, { file, names }: ReturnType<typeof exportsOf>[number]) {
    mkdirSync(directory, { recursive: true });
    const lib = "lib" + file.ext;
    writeFileSync(join(directory, lib), file.text);
    const all = [...names, notThere];
    const quoted = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
    writeFileSync(
      join(directory, "barrel.ts"),
      `export { ${all.map((name, i) => `${quoted(name)} as _${i}`).join(", ")} } from "./${lib}";\n`,
    );
    writeFileSync(
      join(directory, "entry.ts"),
      `import { ${all.map((_, i) => `_${i}`).join(", ")} } from "./barrel";\nconsole.log(${all.map((_, i) => `typeof _${i}`).join(", ")});\n`,
    );
    const result = await Bun.build({
      entrypoints: [join(directory, "entry.ts")],
      target: "bun",
      throw: false,
      plugins: [
        {
          name: "the imports of the file under test",
          setup(build) {
            build.onResolve({ filter: /.*/ }, ({ importer }) =>
              importer.endsWith(lib) ? { path: join(root, "stub.cjs") } : undefined,
            );
          },
        },
      ],
    });
    const missing = result.logs.flatMap(log => {
      const [, from, name] = /^No matching export in "(.*)" for import "(.*)"$/.exec(log.message) ?? [];
      return from?.endsWith(lib) ? [name] : [];
    });
    const errors = result.logs.filter(log => log.level === "error");
    return result.success || missing.length === errors.length ? missing : undefined;
  }

  const wrong: string[] = [];
  let [built, reported] = [0, 0];
  const sample = paths.filter((_, index) => index % every === 0);
  for (let at = 0; at < sample.length; at += 16) {
    const modules = sample
      .slice(at, at + 16)
      .flatMap(path => exportsOf(filesOf(path, bundle.get(path)!.toString("utf8"))).map(module => ({ path, module })));
    const results = modules.map(({ module }, index) => missingExports(join(root, String(at), String(index)), module));
    for (const [index, missing] of (await Promise.all(results)).entries()) {
      if (!missing) continue;
      built++;
      if (missing.includes(notThere)) reported++;
      const { path, module } = modules[index];
      wrong.push(...missing.filter(name => name !== notThere).map(name => `${path} ${module.file.name}: ${name}`));
    }
  }

  expect(wrong).toEqual([]);
  // A file with `export =`, or one that the linker cannot be sure of, keeps a name that is not there.
  expect(built).toBeGreaterThan(4);
  expect(reported / built).toBeGreaterThan(0.75);
});
