// A prototype of per-Thread module copies.
//
//   BUN_FEATURE_FLAG_THREAD_MODULES=1 bun --useJSThreads app.js
//   bun scripts/thread-modules.ts app.js --outfile=app [--bundle] [--define=NAME=VALUE]
//
// A require() or import() loads into the graph of the running Thread if it is written inside a function of a shared
// module that is not in node_modules. Any other load goes to the graph of the module that it is written in.
//
// A bundled or compiled module can be evaluated only once. So all that such loads lead to is bundled a second time, into
// one function, and a graph is one call of that function. Such a copy has the limits of a bundle: it is strict code, it has
// one import.meta, names that collide are changed, and neither a computed name nor an alias of require is followed.
import type { BuildConfig, BunPlugin } from "bun";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import ts from "typescript";

type Edit = [start: number, end: number, text: string];

const quote = JSON.stringify;
const codeFile = /\.[cm]?[jt]sx?$/;
const parse = (path: string, text: string) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
const isNamed = (node: ts.Node, name: string) => ts.isIdentifier(node) && node.text === name;

function applyEdits(text: string, edits: Edit[]) {
  let result = "";
  let position = 0;
  for (const [start, end, replacement] of edits.sort((a, b) => a[0] - b[0])) {
    result += text.slice(position, start) + replacement;
    position = end;
  }
  return result + text.slice(position);
}

function findLoadsInFunctions(file: ts.SourceFile) {
  const loads: { call: ts.CallExpression; isOnlyOnThread: boolean }[] = [];
  (function visit(node: ts.Node, owner?: ts.Node) {
    if (ts.isFunctionLike(node) && node.parameters.some(parameter => isNamed(parameter.name, "require"))) return;
    if (ts.isFunctionLike(node) || ts.isClassElement(node)) owner = node;
    if (owner && ts.isCallExpression(node) && node.arguments.length) {
      const [name] = node.arguments;
      const isLoad = /^(import|(module\.|import\.meta\.)?require)$/.test(node.expression.getText());
      if (isLoad && !(ts.isStringLiteralLike(name) && (isBuiltin(name.text) || /^bun(:|$)|\.node$/.test(name.text)))) {
        const start = owner.parent;
        const isStarted =
          ts.isNewExpression(start) && isNamed(start.expression, "Thread") && start.arguments?.[0] === owner;
        // What follows an await may run on the main thread.
        const isSynchronous = ts.isArrowFunction(owner) && !owner.modifiers?.length;
        loads.push({ call: node, isOnlyOnThread: isStarted && isSynchronous });
      }
    }
    ts.forEachChild(node, child => visit(child, owner));
  })(file);
  return loads;
}

// A copy's functions can run on any thread, so its lazy loads need what ModuleClaim does.
const claims = /* js */ `
class __Claims {
  lock = new Lock();
  changed = new Condition();
  owners = new Map();
  waits = new Map();
  startedIn = new ThreadLocal();
  constructor(count) {
    this.done = new Int32Array(count);
  }
  begin(index) {
    if (Atomics.load(this.done, index)) return false;
    const self = Thread.current.id;
    return this.lock.hold(() => {
      while (this.owners.has(index)) {
        if (this.startedIn.value?.includes(index)) return false;
        for (let owner = this.owners.get(index); owner !== undefined; owner = this.owners.get(this.waits.get(owner)))
          if (owner === self) return false;
        this.waits.set(self, index);
        this.changed.wait(this.lock);
        this.waits.delete(self);
      }
      if (this.done[index]) return false;
      this.owners.set(index, self);
      return true;
    });
  }
  // A Thread does not wait for the modules that started it.
  inherit(fn) {
    const indexes = [...(this.startedIn.value ?? [])];
    const self = Thread.current.id;
    this.lock.hold(() => this.owners.forEach((owner, index) => owner === self && indexes.push(index)));
    if (!indexes.length || typeof fn !== "function") return fn;
    return (...args) => ((this.startedIn.value = indexes), fn(...args));
  }
  end(index, done) {
    this.lock.hold(() => {
      Atomics.store(this.done, index, done);
      this.owners.delete(index);
      this.changed.notifyAll();
    });
  }
}`;

function wrapBundle(bundle: string) {
  const edits: Edit[] = [];
  let imports = "";
  let loads = "";
  let count = 0;
  const file = parse("bundle.mjs", bundle);
  (function visit(node: ts.Node) {
    const fn = ts.isNewExpression(node) && isNamed(node.expression, "Thread") && node.arguments?.[0];
    if (fn && !ts.isSpreadElement(fn))
      edits.push([fn.getStart(), fn.getStart(), "__claims.inherit("], [fn.end, fn.end, ")"]);
    ts.forEachChild(node, visit);
  })(file);
  for (const statement of file.statements) {
    const start = statement.getStart();
    if (ts.isImportDeclaration(statement)) {
      imports += statement.getText() + "\n";
      edits.push([start, statement.end, ""]);
    } else if (ts.isExportDeclaration(statement)) {
      for (const { name, propertyName = name } of (statement.exportClause as ts.NamedExports).elements)
        loads += `${name.text}: ${propertyName.text},`;
      edits.push([start, statement.end, ""]);
    } else if (ts.isVariableStatement(statement)) {
      const [{ name, initializer }] = statement.declarationList.declarations;
      if (isNamed(name, "__require")) edits.push([start, statement.end, ""]);
      if (!initializer || !ts.isCallExpression(initializer)) continue;
      const isCommonJS = isNamed(initializer.expression, "__commonJS");
      if (!isCommonJS && !isNamed(initializer.expression, "__esm")) continue;
      const index = count++;
      const [value, error] = [`__value${index}`, `__error${index}`];
      const begin = `var ${value}, ${error}; function ${name.getText()}() { if (__claims.begin(${index})) { try {`;
      const end = `__claims.end(${index}, 1); }`;
      const [before, after] = isCommonJS
        ? [
            `${begin} ${value} = { exports: {} }; (`,
            `)(${value}.exports, ${value}); } catch (e) { __claims.end(${index}, 0); throw e; } ${end} return ${value}.exports; }`,
          ]
        : [
            `${begin} ${value} = (`,
            `)(); } catch (e) { ${error} = [e]; } ${end} if (${error}) throw ${error}[0]; return ${value}; }`,
          ];
      const [body] = initializer.arguments;
      edits.push([start, body.getStart(), before], [body.end, statement.end, after]);
    }
  }
  return `${imports}${claims}
function __createGraph(__claims) {
${applyEdits(bundle, edits).replaceAll(/\b__require\b/g, "require")}
return { ${loads} };
}
const __graphs = new ThreadLocal();
export const __isOnThread = () => Thread.current.id !== 0;
export const __threadGraph = () => (__graphs.value ??= __createGraph(new __Claims(${count})));
export function __sharedName(name) {
  if (__isOnThread() && !/^(node|bun):/.test(name)) throw new Error("A Thread cannot load a copy by a computed name: " + name);
  return name;
}
`;
}

/** The `files` to build the program with. None if it has no threads, or nothing to copy. */
export async function filesForThreadModules(entry: string, config: Pick<BuildConfig, "define" | "external">) {
  const texts = new Map<string, string>();
  const reader: BunPlugin = {
    name: "thread-modules",
    setup(build) {
      // Neither `bun run` nor the compiler has the bundler's "development" condition.
      build.onResolve({ filter: /^[^./]/ }, ({ path, importer, kind }) => {
        try {
          const file =
            kind === "require-call" ? createRequire(importer).resolve(path) : Bun.resolveSync(path, dirname(importer));
          const folder = /^.*node_modules[\\/](@[^\\/]+[\\/])?[^\\/]+/.exec(file)?.[0];
          if (folder && readFileSync(join(folder, "package.json"), "utf8").includes('"development"'))
            return { path: file };
        } catch {}
      });
      build.onLoad({ filter: codeFile }, ({ path }) => {
        if (!existsSync(path)) return;
        const text = readFileSync(path, "utf8");
        texts.set(path, text);
        // The bundler does not follow such a require().
        const contents = text.replace(/\bconst require = createRequire\(import\.meta\.url\);/, "");
        return contents === text ? undefined : { contents };
      });
    },
  };
  const common = { ...config, target: "bun", plugins: [reader] } satisfies Partial<BuildConfig>;
  await Bun.build({ ...common, entrypoints: [entry] });
  if (!texts.values().some(text => /\bnew Thread\b/.test(text))) return {};

  const graphPath = join(dirname(entry), "thread-graph.generated.mjs");
  const files: Record<string, string> = {};
  const loaders: Record<string, string> = {};
  let count = 0;
  for (const path of [...texts.keys()].sort()) {
    if (/[\\/]node_modules[\\/]/.test(path)) continue;
    const file = parse(path, texts.get(path)!);
    const edits: Edit[] = [];
    for (const { call, isOnlyOnThread } of findLoadsInFunctions(file)) {
      const [name] = call.arguments;
      if (!ts.isStringLiteralLike(name)) {
        edits.push([name.getStart(), name.getStart(), "__sharedName("], [name.end, name.end, ")"]);
        continue;
      }
      const load = `load${count++}`;
      const loader = `${path}.loads.js`;
      loaders[loader] ??= "";
      loaders[loader] += `export const ${load} = () => ${call.getText().replace(/^(module|import\.meta)\./, "")};\n`;
      const own = `__threadGraph().${load}()`;
      edits.push([
        call.getStart(),
        call.end,
        isOnlyOnThread ? own : `__same(__isOnThread() ? ${own} : ${call.getText()})`,
      ]);
    }
    if (!edits.length) continue;
    const names = "{ __isOnThread, __threadGraph, __sharedName }";
    const first = file.statements
      .find(it => !ts.isExpressionStatement(it) || !ts.isStringLiteral(it.expression))!
      .getStart();
    const isModule = ts.isExternalModule(file) || /\.m[jt]s$/.test(path);
    const binding = isModule
      ? `import ${names} from ${quote(graphPath)};`
      : `const ${names} = require(${quote(graphPath)});`;
    // __same() keeps a statement from beginning with a parenthesis.
    edits.unshift([first, first, `;${binding} function __same(value) { return value; } `]);
    files[path] = applyEdits(file.text, edits);
  }
  if (!Object.keys(files).length) return {};

  const root = Object.keys(loaders)
    .map(path => `export * from ${quote(path)};\n`)
    .join("");
  const { outputs } = await Bun.build({
    ...common,
    entrypoints: [graphPath],
    files: { ...loaders, [graphPath]: root },
  });
  return { ...files, [graphPath]: wrapBundle(await outputs[0].text()) };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      outfile: { type: "string", default: "out" },
      bundle: { type: "boolean" },
      define: { type: "string", multiple: true, default: [] },
      external: { type: "string", multiple: true, default: [] },
    },
  });
  const entry = resolve(positionals[0]);
  const config = { define: Object.fromEntries(values.define.map(it => it.split(/=(.*)/s))), external: values.external };
  const { outputs } = await Bun.build({
    ...config,
    entrypoints: [entry],
    target: "bun",
    files: await filesForThreadModules(entry, config),
    ...(values.bundle ? {} : { compile: { outfile: values.outfile, aot: true } }),
  });
  if (values.bundle) await Bun.write(values.outfile, outputs[0]);
}
