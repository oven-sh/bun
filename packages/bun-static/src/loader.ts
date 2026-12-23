// Edits a bundle where it would not do what Bun's module loader does.

import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { Bundle } from "./bundle";
import { mentions, statementsOf } from "./parse";
import { awaits, boundNames, children, isClass, isFunction, type Node, type Var } from "./scope";
import { hasInCode } from "./skim";
import {
  applyEdits,
  declarationsOf,
  makeSloppy,
  mayNeedSloppy,
  prune,
  resolveAlone,
  saysUseStrict,
  seesGlobals,
  type Edit,
} from "./sloppy";
import { ToolFailure } from "./tools";

/** Where a file is at run time. */
export const virtualPath = (path: string, entry: string) =>
  "/$bunfs/root/" + relative(dirname(entry), path).replace(/^(\.\.\/)*/, up => up.replaceAll("..", "_.._"));

export const packageOf = (path: string) => /^.*\/node_modules\/((@[^/]+\/)?[^/]+)\//.exec(path)?.[1];
/** The directory of its package, with a slash at the end. */
export const homeOf = (path: string) => /^.*\/node_modules\/(@[^/]+\/)?[^/]+\//.exec(path)?.[0];

export function metaOf(path: string) {
  const [url, dir] = [`file://${encodeURI(path)}`, dirname(path)];
  return { url, path, filename: path, dir, dirname: dir, file: basename(path) };
}

const manifests = new Map<string, string>();
/** The text of the nearest file of that name. */
export function nearest(name: string, path: string): string {
  const file = join(dirname(path), name);
  return manifests.getOrInsertComputed(file, () =>
    existsSync(file) ? readFileSync(file, "utf8") : path === "/" ? "" : nearest(name, dirname(path)),
  );
}
export const isInModulePackage = (path: string) => /"type":\s*"module"/.test(nearest("package.json", path));
/** In front of the statements of an entry that is CommonJS. */
export const COMMON_JS_ENTRY = "/* CommonJS */";
/** Ends a program whose engine may load modules that the compiler has not seen. */
export const READS_DISK = "/* code from disk */";
/** Text that the build has not seen may replace the methods of the built-ins. */
export const FOLDS_NO_METHOD = "/* methods may be replaced */";
/** Whether something may declare global variables that the global object lacks. */
export const runsScripts = (source: string) => source.includes("runInThisContext") || source.includes(READS_DISK);

/** In front of what may be an import or an export, so that those are found without another parse of everything. */
export const LINK = `/*${crypto.randomUUID()}*/`;

/** A larger bundle does without dead zones, which would cost it code and the outline of its variables. */
const MAX_EXACT_SOURCE = 1_000_000;
const ASKS_FOR_RELATIVES =
  /\bmodule\d*\)?\??\.(parent|children|loaded|paths?|id|filename)\b|\brequire\.main\b|__require\.main\b|\.mainModule\b/;
export const asksForRelatives = (source: string) =>
  ASKS_FOR_RELATIVES.test(source) || (/\.[\w$]+ = module\d*;/.test(source) && /\.children\b/.test(source));
/** Only for such a source do module objects have the paths of the build. */
export const READS_PATHS =
  /\b__(dir|file)name\b|(?<!\bmeta)\.filename\b|(\bmodule\d*|\bparent|\bmain|mainModule)\)?\??\.(id|paths?|children)\b/;
const OF_COMPILER = /^__(module|later|require)$/;
/** A file that has thrown runs again. */
const PLAIN_HELPER = `(cb, mod) => () => {
  if (!mod) try { cb((mod = { exports: {} }).exports, mod); } catch (error) { mod = undefined; throw error; }
  return mod.exports;
}`;
const FULL_HELPER = `(cb, file, mod) => (parent = null) => {
  const isNew = !mod;
  if (isNew) mod = __newModule(file, parent);
  if (parent && (isNew || !parent.children.includes(mod))) parent.children.push(mod);
  if (isNew)
    try { cb(mod.exports, mod, mod); }
    catch (error) { if (parent) parent.children = parent.children.filter(child => child !== mod); mod = undefined; throw error; }
  return mod.exports;
}, __mainModule, __newModule = (filename, parent) => {
  const path = filename.slice(0, filename.lastIndexOf("/"));
  return { id: parent ? filename : ".", path, exports: {}, filename, loaded: true, parent, children: [], paths: [path + "/node_modules"] };
}`;
const EXPORT_HELPER = `(target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
  __defProp(target, Symbol.toStringTag, { value: "Module" });
  Object.setPrototypeOf(target, null);
}`;
/** An import from CommonJS has the value that the file left. A getter still waits for its first use. */
const IMPORT_HELPER = `(mod, isNodeMode) => {
  var isObject = (mod && typeof mod === "object") || typeof mod === "function";
  var cache = isNodeMode ? (__toESMCache_node ??= new WeakMap()) : (__toESMCache_esm ??= new WeakMap());
  var to = isObject && cache.get(mod);
  if (to) return to;
  to = __create(null);
  var [keys, hasDefault] = isObject ? [__getOwnPropNames(mod), __hasOwnProp.call(mod, "default")] : [[], false];
  var isMarked = isObject && !isNodeMode && mod.__esModule;
  if (!hasDefault) keys.push("default");
  for (var key of keys.sort())
    if (key === "default" && !(isMarked && hasDefault)) __defProp(to, key, { value: mod, enumerable: true });
    else if (key !== "__esModule" || !isMarked) {
      var { value, enumerable } = Object.getOwnPropertyDescriptor(mod, key) ?? {};
      if (value === undefined) __defProp(to, key, { get: __accessProp.bind(mod, key), enumerable });
      else __defProp(to, key, { value, enumerable: enumerable || !isMarked });
    }
  __defProp(to, Symbol.toStringTag, { value: "Module" });
  if (isObject) cache.set(mod, to);
  return to;
}`;
export const SERVE = `if (__default && typeof __default.fetch === "function" && typeof __default.stop !== "function") {
  const { development, protocol, hostname, port } = Bun.serve(__default);
  console.debug("Started " + (development ? "development " : "") + "server: " + protocol + "://" + hostname + ":" + port);
}`;

export const variablesIn = (n: Node): Node[] =>
  n.kind === "var" ? [n] : isFunction(n) || isClass(n) ? [] : children(n).flatMap(variablesIn);
export const returns = (n: Node): boolean =>
  n.type === "ReturnStatement" || n.meta?.name === "new" || (!isFunction(n) && children(n).some(returns));
/** In CommonJS, that is `exports`. */
export const hasThis = (n: Node): boolean =>
  n.type === "ThisExpression" || (!/^(Function|ClassBody)/.test(n.type) && children(n).some(hasThis));

const throws = (n: Node): boolean =>
  n.type === "ThrowStatement" || (/(?<!Expression)Statement$|Case$|Clause$/.test(n.type) && children(n).some(throws));
/** The directive of a CommonJS file that may be required again after it has thrown. The others keep their variables in the image. */
export const RUNS_AGAIN = "runs again";

export function exportsOf(s: Node): [string, string][] {
  if (s.type !== "ExportNamedDeclaration" || s.source) return [];
  if (!s.declaration) return s.specifiers.map((e: Node) => [e.exported.name ?? e.exported.value, e.local.name]);
  return (s.declaration.declarations ?? [s.declaration]).flatMap((d: Node) =>
    boundNames(d.id).map(id => [id.name, id.name]),
  );
}

/** `isScript` says that the source is an entry of CommonJS that did not need the bundler. */
export function emulateLoader(
  { source, origins, metafile }: Bundle,
  entry: string,
  isScript: boolean,
  edits: Edit[] = [],
) {
  const isBundled = !!metafile;
  const [undeclared, topLevel] = [new Map<string, boolean>(), new Set<string>()];
  const sloppyFiles = new Map<string, boolean>();
  const isSloppy = (path: string) => sloppyFiles.getOrInsertComputed(path, readsAsSloppy);
  function readsAsSloppy(path: string) {
    if (path !== entry && !/\.[cm]?[jt]sx?$/.test(path)) return false;
    const text = readFileSync(path, "utf8");
    // For the bundler, a direct `eval` makes a file without exports CommonJS.
    const isModule =
      text.includes("eval(") && (/\.m[jt]s$/.test(path) || hasInCode(text, /^import(?! type\b|\s*[(.]| \w+ =)\b/gm));
    return !saysUseStrict(text) && (!isModule || hasInCode(text, /\b(exports\.|module\.exports)/g));
  }
  const top = /^(#!.*\n)?/.exec(source)![0].length;
  if (isScript) {
    const program = { type: "Program", start: 0, end: source.length, body: [...statementsOf(source)] };
    if (!isSloppy(entry) || awaits(program)) return source;
    const changes = makeSloppy(resolveAlone(program), undeclared);
    return applyEdits(source, [[top, top, `"use sloppy";${declarationsOf(undeclared, source)}`], ...changes]);
  }

  const text = (n: Node) => source.slice(n.start, n.end);
  const replace = (n: Node, by: string) => edits.push([n.start, n.end, by]);
  const hasRelatives = /^var __commonJS = /m.test(source) && asksForRelatives(source);
  const readsPaths = hasRelatives && READS_PATHS.test(source);
  const quotedPath = () => JSON.stringify(readsPaths ? file : virtualPath(file, entry));
  const main = /^export default (require_[\w$]+)\(\);$/m.exec(source.slice(-500))?.[1];
  const files = new Map<string, string>();
  const databases: string[] = [];
  const exported = new Map<string, string>();
  /** These wait until every file is known. */
  const [imports, requires, joins]: Node[][] = [[], [], []];
  const stars = new Map<Node, string>();
  const helpers = new Set<string>();
  let [file, end, isUnwrapped, isInFiles, exportsValue] = [entry, 0, false, false, false];

  const matters = mentions(source, /__(toESM|reExport|promiseAll)\(|\bimport\.|require_|\.main/g);
  /** By the names of their wrappers: the files that are required in a `try`, how often each may be, and where the bodies of those that throw start. */
  const [tried, requests, throwing] = [new Set<string>(), new Map<string, number>(), new Map<string, number>()];
  /** "repeats" counts the loops and functions around it. */
  function visit(n: Node, isWrapped: boolean, isTried = false, repeats = -isWrapped) {
    if (!matters(n)) return;
    const { callee, object, property } = n;
    if (callee?.name?.startsWith("require_")) {
      requests.set(callee.name, (requests.get(callee.name) ?? 0) + 1 + repeats);
      if (isTried) tried.add(callee.name);
    }
    if (callee?.name === "__toESM" && helpers.has(callee.name)) imports.push(n);
    if (callee?.name === "__promiseAll" && helpers.has("__esm") && !isWrapped) joins.push(callee);
    if (callee?.name === "__reExport" && helpers.has(callee.name) && n.arguments[1]?.name)
      stars.set(n.arguments[1], file);
    if (hasRelatives && isWrapped && callee?.name?.startsWith("require_") && !n.arguments.length) requires.push(n);
    if (hasRelatives && main && /^(__require\.main|process\.mainModule)$/.test(`${object?.name}.${property?.name}`))
      return void replace(n, "__mainModule");
    if (object?.meta?.name === "import" && file !== entry && !n.computed && !/^ = /.test(source.substr(n.end, 3))) {
      const known = metaOf(virtualPath(file, entry));
      if (Object.hasOwn(known, property.name)) replace(n, JSON.stringify(known[property.name as "url"]));
    }
    for (const whole of file === entry || !isInFiles ? [] : (n.arguments ?? [n.init ?? n.value]))
      if (whole?.meta?.name === "import") {
        const known = JSON.stringify({ ...metaOf(virtualPath(file, entry)), main: false }).slice(0, -1);
        // The bundle may have variables with the names of globals.
        const here = JSON.stringify(dirname(virtualPath(file, entry)).replace("/$bunfs/root", ".") + "/");
        const members = [
          ...["env", "require"].map(key => `get ${key}() { return import.meta.${key}; }`),
          ...["resolve", "resolveSync"].map(
            key => `${key}(name) { return import.meta.${key}(name[0] === "." ? ${here} + name : name); }`,
          ),
        ];
        replace(whole, `${known}, ${members.join(", ")} }`);
      }
    repeats += +/^(For|While|DoWhile)|Function/.test(n.type);
    for (const child of children(n)) visit(child, isWrapped, isTried || child === n.block, repeats);
  }
  /** Several variables in one declaration may have been gathered by the bundler. */
  function restoreKeyword({ kind, start, declarations: [first, second] = [] }: Node) {
    const keyword = kind === "var" && first.init && !second && origins.keywordBefore(first.start);
    if (keyword) edits.push([start, start + kind.length, keyword]);
  }
  /** The bundler leaves the variable of `if (x) var y` inside of a module's body, where its functions and exports miss it. */
  function hoistVariables(s: Node, parent: Node) {
    for (const n of children(parent))
      if (n.kind === "var" && [parent.consequent, parent.alternate, parent.body].includes(n)) {
        const names = n.declarations.flatMap((d: Node) => boundNames(d.id).map(id => id.name));
        edits.push([s.start, s.start, names.length ? `var ${names};` : ""], [n.start, n.declarations[0].start, "0, "]);
      } else if (/Statement$|^(SwitchCase|CatchClause)$/.test(n.type)) hoistVariables(s, n);
  }
  /** The build can only run whole top-level statements. */
  function unwrap(s: Node, wrapper: Node) {
    const variables: Var[] = [...wrapper.fn.scope.vars.values()];
    if (source.split(`${main}(`).length > 2 || returns(wrapper.body) || /\b(eval|with) ?\(/.test(text(s))) return false;
    if (wrapper.fn.scope.parent.vars.values().some((v: Var) => v.refs.length)) return false;
    if (variables.some(v => topLevel.has(v.name) || OF_COMPILER.test(v.name) || (v.kind === "param" && v.early)))
      return false;
    // Only the body of a function can declare a name in both ways.
    const declared = new Set(wrapper.body.body.map((n: Node) => n.type === "FunctionDeclaration" && n.id.name));
    const patterns = variablesIn(wrapper.body).flatMap(n => n.declarations);
    if (patterns.some(d => boundNames(d.id).some(id => declared.has(id.name)))) return false;
    const made = hasRelatives ? `__mainModule = __newModule(${quotedPath()}, null)` : "{ exports: {} }";
    // The text of a function shows the first, also for `this`.
    const names = [wrapper.params[0]?.name ?? "__entry0", "__entry1"];
    const head = `var __thisModule = ${made}, ${names[0]} = __thisModule.exports, ${names[1]} = __thisModule;`;
    edits.push(
      [s.start, wrapper.body.start + 1, hasRelatives || wrapper.params.length ? head : ""],
      [wrapper.end - 1, s.end, ""],
    );
    wrapper.params.forEach(({ v, name }: Node, n: number) => {
      for (const { node } of v.refs) replace(node, `${node.parent.shorthand ? `${name}: ` : ""}${names[n]}`);
    });
    return true;
  }
  // Unless undeclared names become variables, `makeSloppy` and `unwrap` only look for these.
  const mayChange = seesGlobals(source) && mentions(source, /\b(eval\b|with \(|exports|module)|\.arguments\b/g);
  function visitFile(s: Node, name: string, wrapper: Node) {
    files.set(name, file);
    if (throws(wrapper.body)) throwing.set(name, wrapper.body.start + 1);
    // Bun takes a file that is imported for a module, unless it has a sign of CommonJS.
    const isModule =
      !wrapper.params.length &&
      !/require|__(dir|file)name|with \(/.test(text(wrapper)) &&
      source.includes(`__toESM(${name}(`);
    const [inside, sloppy] = [wrapper.body.start + 1, isSloppy(file) && !isModule];
    if (mayChange && (sloppy || name === main))
      prune(wrapper.body, n => mayChange(n) || (name === main && n.type === "ArrowFunctionExpression"));
    const mayNeed = sloppy && mayNeedSloppy(wrapper);
    const resolves = mayNeed || (sloppy && !!process.env.BUN_STATIC_VERIFY);
    if (resolves || name === main) resolveAlone(wrapper);
    if (name === main)
      exportsValue = wrapper.body.body.some((n: Node) => /^module\d*\.exports = /.test(source.substr(n.start, 24)));
    if (sloppy) edits.push([inside, inside, `"use sloppy";`]);
    if (name === main) edits.push([inside, inside, COMMON_JS_ENTRY]);
    if (mayNeed) for (const edit of makeSloppy(wrapper, undeclared)) edits.push(edit);
    else if (resolves) {
      const missed = new Map<string, boolean>();
      if (makeSloppy(wrapper, missed).length || missed.size)
        throw new ToolFailure(`mayNeedSloppy is wrong about ${file}`);
    }
    if ((name === main && (isUnwrapped = unwrap(s, wrapper))) || !hasRelatives) return;
    const [exports = "__unused0", module = "__unused1"] = wrapper.params.map(text);
    edits.push([wrapper.start, inside - 1, `function(${exports}, ${module}, __thisModule) `]);
    edits.push([wrapper.end, wrapper.end, `, ${quotedPath()}`]);
    if (name === main) edits.push([inside, inside, "__mainModule = __thisModule;"]);
  }

  const isExact = source.length < MAX_EXACT_SOURCE;
  for (const s of statementsOf(source)) {
    const comment =
      isBundled &&
      source
        .slice(end, s.start)
        .match(/(?<=^\/\/ ).+/gm)
        ?.findLast(existsSync);
    [file, end] = [comment ? resolve(comment) : file, s.end];
    if (/^(Import|Export)/.test(s.type)) edits.push([s.start, s.start, LINK]);
    const { id, init } = (isBundled && s.declarations?.[0]) || {};
    // A file that is a bundle itself may have brought helpers of the same names.
    const helper = !(isInFiles ||= !!comment) && id?.name;
    helpers.add(helper);
    const wrapper =
      helpers.has("__commonJS") &&
      init?.callee?.name === "__commonJS" &&
      init.arguments[0].type === "FunctionExpression" &&
      init.arguments[0];
    const earlierImports = imports.length;
    if (helper === "__commonJS" && text(init).startsWith("(cb, mod) => () => (mod ||"))
      replace(init, hasRelatives ? FULL_HELPER : PLAIN_HELPER);
    else if (helper === "__export" && text(init).includes("get: all[name]")) replace(init, EXPORT_HELPER);
    else if (helper === "__toESM" && IMPORT_HELPER.match(/(?<![".])__\w+/g)!.every(name => topLevel.has(name)))
      replace(init, IMPORT_HELPER);
    else if (s.type === "ExportDefaultDeclaration" && isUnwrapped) replace(s, "");
    else visit(s, !!wrapper);
    // The bundler does not rename a variable that hides a helper which is not needed there.
    if (imports.length > earlierImports && hasInCode(text(s), /\b__toESM = |\bfunction __toESM\(/g))
      imports.length = earlierImports;
    if (isBundled && isExact && !file.includes("/node_modules/"))
      (wrapper ? wrapper.body.body : [s]).forEach(restoreKeyword);
    if (wrapper) visitFile(s, id.name, wrapper);
    if (helpers.has("__esm") && init?.callee?.name === "__esm") hoistVariables(s, init.arguments[0]);
    for (const [name, local] of exportsOf(s)) exported.set(name, local);
    if (s.type === "ExportDefaultDeclaration" && !main && !/Function|Class/.test(s.declaration.type)) {
      edits.push([s.start, s.start + "export default".length, "var __exported ="]);
      exported.set("default", "__exported");
    }
    for (const d of s.declarations ?? s.specifiers ?? [s])
      for (const { name } of boundNames(d.id ?? d.local)) topLevel.add(name);
    for (const d of s.declarations ?? [])
      if (d.id.name && d.init?.type === "NewExpression" && /Database/.test(text(d.init.callee)))
        databases.push(d.id.name);
  }
  // An exported connection keeps its lock, but a variable that no function mentions would end with the top level.
  const lasting = [...databases, ...exported.values()];
  const keeper = lasting.length && /"(bun|node):sqlite"/.test(source) ? `\n;() => [${lasting}];` : "";

  for (const [name, at] of throwing)
    if (tried.has(name) && requests.get(name)! > 1 && name !== main) edits.push([at, at, `"${RUNS_AGAIN}";`]);
  // The bundler may use these without declaring them.
  if (!topLevel.has("__promiseAll")) for (const n of joins) replace(n, "Promise.all");
  for (const [n, path] of stars) {
    if (topLevel.has(n.name)) continue;
    const names =
      readFileSync(path, "utf8")
        .match(/(?<=\bexport\s*\*\s*from\s*["'])[^"']+/g)
        ?.filter(isBuiltin) ?? [];
    const nth = [...stars].filter(
      ([other, of]) => of === path && other.start < n.start && !topLevel.has(other.name),
    ).length;
    if (names[nth]) replace(n, `__module(${JSON.stringify(names[nth])})`);
  }
  for (const n of requires) if (files.has(n.callee.name)) edits.push([n.end - 1, n.end - 1, "__thisModule"]);
  // Bun goes by the package of the file that is imported, and the bundler by the file that imports it.
  for (const {
    arguments: [call],
    end,
  } of imports)
    if (files.has(call.callee?.name))
      edits.push([call.end, end - 1, isInModulePackage(files.get(call.callee.name)!) ? ", 1" : ""]);

  if (exportsValue) exported.set("default", isUnwrapped ? "__thisModule.exports" : `${main}()`);
  const served = /\bfetch\b/.test(source) && exported.get("default");
  const tail = served ? SERVE.replaceAll("__default", () => served) : "";
  return applyEdits(source, [[top, top, declarationsOf(undeclared, source)], ...edits]) + keeper + tail;
}
