// Edits a bundle where it would not do what Bun's module loader does.

import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { Bundle } from "./bundle";
import type { MarkedNamespaces } from "./modules/exports";
import { helpersOf, usualVariables, withGlobals } from "./modules/names";
import type { ModuleObjects } from "./modules/objects";
import type { DeadZones } from "./modules/zones";
import { marking } from "./namespaces";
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
/** In its place in a closed program. */
export const TAKES_PRELOADS = "/* preloads from disk */";
/** Text that the build has not seen may replace the methods of the built-ins. */
export const FOLDS_NO_METHOD = "/* methods may be replaced */";
/** Whether something may declare global variables that the global object lacks. */
export const runsScripts = (source: string) => source.includes("runInThisContext") || source.includes(READS_DISK);

/** In front of what may be an import or an export, so that those are found without another parse of everything. */
export const LINK = `/*${crypto.randomUUID()}*/`;

/** Only for such a source do module objects have the paths of the build. */
export const READS_PATHS =
  /\b__(dir|file)name\b|(?<!\bmeta)\.filename\b|(\bmodule\d*|\bparent|\bmain|mainModule)\)?\??\.(id|paths?|children)\b/;
const unknownHelper = (text: string) => new ToolFailure(`unknown helper of the bundler: ${text}`);
/** A helper that lacks the text would silently stay as it is, and its callers would get the arguments for another. */
export function rewrite(helper: string, old: string | RegExp, by: string | ((old: string) => string)) {
  if (!(typeof old === "string" ? helper.includes(old) : old.test(helper))) throw unknownHelper(helper);
  return helper.replace(old, by as string);
}
const OF_COMPILER = /^__(module|later|require)$/;
/** A file that has thrown runs again. */
const PLAIN_HELPER = `(cb, mod) => () => {
  if (!mod) try { cb((mod = { exports: {} }).exports, mod); } catch (error) { mod = undefined; throw error; }
  return mod.exports;
}`;
/** The prototype lets a printer show the values, as `__aboveNamespaces` of runtime/loader.js does. A prebuilt value may use a function of the entry, but no object. */
const EXPORT_HELPER = `(target, all, isOpen) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
  __defProp(target, Symbol.toStringTag, { value: "Module" });
  Object.setPrototypeOf(target, __aboveExports());
  isOpen || Object.freeze(target);
};
var __aboveExports = ((above) => above).bind(null, Object.create(null, {
  [Symbol.for("nodejs.util.inspect.custom")]: {
    value() {
      return __defProp(Object.assign(Object.create(Object.create(null)), this), Symbol.toStringTag, { value: "Module" });
    },
  },
}))`;
/** A namespace with names is not frozen. It only has getters, so its tag stays writable where a program asks that. */
const withoutFrost = (helper: string) =>
  helper
    .replace(/(\((?:target|to|entry), Symbol\.toStringTag, \{ value: "Module")/g, "$1, writable: true")
    .replaceAll("Object.freeze(", "Object.seal(")
    .replaceAll("Object.isFrozen(", "Object.isSealed(");
export const ASKS_IF_FROZEN = /\.isFrozen\b|\bisFrozen\b[^{}]{0,200}\} = Object\b/;
/** Bun lets a program set that on a namespace. */
export const SETS_MARK =
  /(?:\.__esModule(?<!exports\d*\.__esModule)|\["__esModule"\](?<!exports\d*\["__esModule"\])) (?:\?\?|\|\|)?= |\.assign\([\w$]+, \{\s*__esModule:/;
/** For `__toCommonJS`. To change the prototype at run time would take dynamic objects. */
const withClosedResult = (helper: string) =>
  rewrite(
    rewrite(helper, "__defProp({}, ", "__defProp(Object.isFrozen(from) ? Object.create(__aboveExports()) : {}, "),
    "__moduleCache.set(",
    `if (Object.isFrozen(from)) Object.freeze(__defProp(entry, Symbol.toStringTag, { value: "Module" })); $&`,
  );
/** The bundler makes an import of a `require` of or in these packages. */
const REACT = /\/node_modules\/(react(-dom|-is|-refresh|-client|-server)?|scheduler)\//;
/** An import from CommonJS has the value that the file left. A getter still waits for its first use. */
const IMPORT_HELPER = `(mod, isNodeMode, isClosed) => {
  var isObject = (mod && typeof mod === "object") || typeof mod === "function";
  var cache = isNodeMode ? (__toESMCache_node ??= new WeakMap()) : (__toESMCache_esm ??= new WeakMap());
  var to = isObject && cache.get(mod);
  if (to) return isClosed ? Object.freeze(to) : to;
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
  return isClosed ? Object.freeze(to) : to;
}`;
/** An import does not see the mark of a namespace. */
const IMPORT_HELPER_FOR_NAMESPACES = rewrite(
  IMPORT_HELPER,
  "if (!hasDefault)",
  `if (isObject && Object.getPrototypeOf(mod) === __aboveExports())
    isMarked = false, keys = keys.filter((key) => key !== "__esModule");
  $&`,
);
/** For a program with a namespace that needs the mark of namespaces.ts. The helpers of any other stay as they are. */
const markingExporter = (helper: string) =>
  rewrite(rewrite(helper, "isOpen)", "isOpen, rules)"), "isOpen ||", `if (rules) ${marking("target", "rules")}; $&`);
const markingImporter = (helper: string) =>
  rewrite(
    rewrite(helper, "isClosed)", "isClosed, rules)"),
    "if (isObject) cache.set",
    `if (rules) ${marking("to", "rules")}; $&`,
  );
const markingConverter = (helper: string) =>
  rewrite(
    // To describe an export would read it.
    rewrite(helper, /enumerable: !\(.*/, "enumerable: Object.prototype.propertyIsEnumerable.call(from, key)"),
    "__moduleCache.set(",
    `${marking("entry", "from")}; $&`,
  );
/** What the helpers that are replaced or edited have to be. */
const KNOWN_HELPERS = new Map([
  ["__commonJS", /^\(cb, mod\) => \(\) => \(mod \|\|/],
  ["__export", /^\(target, all\) => [^]*get: all\[name\]/],
  ["__toESM", /^\(mod, isNodeMode, target\) => /],
  ["__toCommonJS", /^\(from\) => [^]*\bkey of [^]*__moduleCache\.set\(from, entry\)/],
]);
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
  zones?: DeadZones,
  objects?: ModuleObjects,
  marks?: MarkedNamespaces,
) {
  const isBundled = !!metafile;
  const [undeclared, topLevel] = [new Map<string, boolean>(), new Set<string>()];
  /** The variables that the entry has at the top level once it has lost its function. */
  const ofEntry = new Set<string>();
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
  const main = /^export default (require_[\w$]+)\(\);$/m.exec(source.slice(-500))?.[1];
  const files = new Map<string, string>();
  const databases: string[] = [];
  const exported = new Map<string, string>();
  /** These wait until every file is known. */
  const imports: Node[] = [];
  /** It gets the module object, if the entry needs a whole one. */
  let startEntry: ((made?: string) => void) | undefined;
  const stars = new Map<Node, string>();
  const helpers = new Set<string>();
  let [file, end, isUnwrapped, isInFiles, exportsValue] = [entry, 0, false, false, false];

  const matters = mentions(source, /__(toESM|reExport)\(|\bimport\.|require_/g);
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
    // A file may have a function of its own by that name.
    if (callee?.name === "__toESM" && helpers.has(callee.name) && !origins.wordAt(callee.start).startsWith(callee.name))
      imports.push(Object.assign(n, { file }));
    if (callee?.name === "__reExport" && helpers.has(callee.name) && n.arguments[1]?.name)
      stars.set(n.arguments[1], file);
    if (callee?.name === "__reExport" && helpers.has(callee.name)) marks?.addStar(n);
    if (callee?.name?.startsWith("require_") && !n.arguments.length)
      objects?.addCall(n, file, isWrapped, imports.at(-1)?.arguments[0] === n);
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
    if (keyword) (edits.push([start, start + kind.length, keyword]), zones?.restored.add(first.start));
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
    for (const { name } of variables) ofEntry.add(name);
    // The text of a function shows the first, also for `this`.
    const names = [wrapper.params[0]?.name ?? "__entry0", "__entry1"];
    const head: Edit = [s.start, wrapper.body.start + 1, ""];
    edits.push(head, [wrapper.end - 1, s.end, ""]);
    startEntry = made => {
      if (made || wrapper.params.length)
        head[2] = `var __thisModule = ${made ?? "{ exports: {} }"}, ${names[0]} = __thisModule.exports, ${names[1]} = __thisModule;`;
    };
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
    if (name === main) isUnwrapped = unwrap(s, wrapper);
  }

  const modules = new Set(
    Object.entries(metafile?.inputs ?? {}).flatMap(([name, { format }]) => (format === "esm" ? resolve(name) : [])),
  );
  /** The namespaces that get more names later. */
  const extended = new Set(source.matchAll(/__reExport\(([\w$]+)/g).map(([, name]) => name));
  const marksNamespaces = SETS_MARK.test(source);
  const restricted = source.includes("isFrozen") && ASKS_IF_FROZEN.test(source) ? withoutFrost : String;
  let [exporter, converter, importer, requirer]: (Node | undefined)[] = [];
  /** Where the arguments of its call of __export end, if it has one. */
  const namespaces = new Map<string, { end?: number; isOpen?: boolean }>();
  /** Whether the exports of a CommonJS file may be the result of that converter. */
  let exportsNamespace = false;

  const endOfHelpers = helpersOf(source).length;
  for (const s of statementsOf(source)) {
    const comment =
      isBundled &&
      source
        .slice(end, s.start)
        .match(/(?<=^\/\/ ).+|(?<=^\/\* ).+(?= \*\/$)/gm)
        ?.findLast(existsSync);
    [file, end] = [comment ? resolve(comment) : file, s.end];
    if (/^(Import|Export)/.test(s.type)) edits.push([s.start, s.start, LINK]);
    const { id, init } = (isBundled && s.declarations?.[0]) || {};
    // A file that is a bundle itself may have brought helpers of the same names.
    const helper = !(isInFiles ||= !!comment) && s.start < endOfHelpers && id?.name;
    if (helper) helpers.add(helper);
    if (KNOWN_HELPERS.get(helper)?.test(usualVariables(text(init)).in(text(init))) === false)
      throw unknownHelper(text(s));
    if (isInFiles) (zones?.add(s), marks?.add(s, file));
    const wrapper =
      helpers.has("__commonJS") &&
      init?.callee?.name === "__commonJS" &&
      init.arguments[0].type === "FunctionExpression" &&
      init.arguments[0];
    if (
      id?.name?.startsWith("require_") &&
      helpers.has(init?.callee?.name) &&
      !wrapper &&
      isFunction(init.arguments[0])
    )
      throw unknownHelper(source.slice(s.start, init.arguments[0].body.start));
    if (isInFiles) objects?.add(s, file, wrapper || undefined);
    const earlierImports = imports.length;
    if (helper === "__commonJS") requirer = init;
    else if (helper === "__export") exporter = init;
    else if (helper === "__toESM") importer = init;
    else if (helper === "__toCommonJS") converter = init;
    else if (s.type === "ExportDefaultDeclaration" && isUnwrapped) replace(s, "");
    else visit(s, !!wrapper);
    if (exporter && s.expression?.callee?.name === "__export") {
      const [{ name }, { end }] = s.expression.arguments;
      const isOpen = marksNamespaces || extended.has(name) || !modules.has(file);
      if (isOpen) edits.push([end, end, ", true"]);
      namespaces.set(name, { end, isOpen });
    } else if (helpers.has("__reExport") && extended.has(id?.name) && init?.properties?.length === 0)
      namespaces.set(id.name, {});
    // The bundler does not rename a variable that hides a helper which is not needed there.
    if (imports.length > earlierImports && hasInCode(text(s), /\b__toESM = |\bfunction __toESM\(/g))
      imports.length = earlierImports;
    if (isBundled && !file.includes("/node_modules/")) (wrapper ? wrapper.body.body : [s]).forEach(restoreKeyword);
    if (wrapper) visitFile(s, id.name, wrapper);
    if (converter && wrapper?.params?.[1])
      exportsNamespace ||= text(s).includes("__toCommonJS(") && /\.exports = (?!\{|function|class )/.test(text(s));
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

  let hasMarks = false;
  for (const [name, { end, isOpen }] of namespaces) {
    const rules = marks?.ofModule(name);
    if (!rules) continue;
    hasMarks ||= !!end;
    if (end) edits.push([end, end, `${isOpen ? "" : ", false"}, ${rules}`]);
    // A statement next to its declaration would keep all that follows from being prebuilt.
    else
      for (const target of marks!.targetsOfStars(name))
        replace(target, `(${marking(text(target), rules)}, ${text(target)})`);
  }
  if (exporter) replace(exporter, restricted(hasMarks ? markingExporter(EXPORT_HELPER) : EXPORT_HELPER));
  exportsNamespace &&= !!exporter;
  function editConverter(helper: string) {
    if (marks?.hasRequired) helper = markingConverter(helper);
    if (exporter) helper = withClosedResult(helper);
    if (exportsNamespace)
      helper = rewrite(helper, "Object.isFrozen(from) ?", 'from[Symbol.toStringTag] === "Module" ?');
    if (marksNamespaces || (exportsNamespace && /\.__esModule = |\b__esModule: /.test(source)))
      helper = rewrite(helper, "{ value: true }", "{ value: true, writable: true }").replace(".freeze(", ".seal(");
    return restricted(helper);
  }
  if (converter) replace(converter, usualVariables(text(converter)).around(text(converter), editConverter));
  for (const [name, at] of throwing)
    if (tried.has(name) && requests.get(name)! > 1 && name !== main) edits.push([at, at, `"${RUNS_AGAIN}";`]);
  // The bundler may use these without declaring them.
  if (helpers.has("__esm") && !topLevel.has("__promiseAll") && source.includes("await __promiseAll("))
    edits.push([top, top, "function __promiseAll(list) { return Promise.all(list); }\n"]);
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
  const described = objects?.finish(top, isUnwrapped);
  if (requirer) replace(requirer, described?.helper ?? PLAIN_HELPER);
  startEntry?.(described?.main);
  edits = edits.concat(described?.edits ?? []);
  const isNamespace = ({ arguments: [call], start, file }: Node) =>
    !/\bimport_[\w$]+ = $|, $/.test(source.substring(start - 80, start)) &&
    !REACT.test(files.get(call.callee.name) + file);
  /** All imports of a file share one object, which the first of them makes. */
  const markedFiles = new Map<string, string>();
  for (const n of marks && importer ? imports : []) {
    const path = files.get(n.arguments[0].callee?.name);
    const rules = path && !markedFiles.has(path) && isNamespace(n) && marks!.ofScript(n.start);
    if (rules) markedFiles.set(path, rules);
  }
  if (importer) {
    if (!IMPORT_HELPER.match(/(?<![".])__\w+/g)!.every(name => topLevel.has(name))) throw unknownHelper(text(importer));
    const helper = exportsNamespace ? IMPORT_HELPER_FOR_NAMESPACES : IMPORT_HELPER;
    replace(importer, restricted(markedFiles.size ? markingImporter(helper) : helper));
  }
  // Bun goes by the package of the file that is imported, and the bundler by the file that imports it.
  for (const n of imports) {
    const [call] = n.arguments;
    const path = files.get(call.callee?.name);
    if (!path) continue;
    const [mode, isClosed, rules] = [
      +isInModulePackage(path),
      isNamespace(n) && !marksNamespaces,
      markedFiles.get(path),
    ];
    const rest = rules ? `, ${mode}, ${isClosed}, ${rules}` : isClosed ? `, ${mode}, true` : mode ? ", 1" : "";
    edits.push([call.end, n.end - 1, rest]);
  }

  if (exportsValue) exported.set("default", isUnwrapped ? "__thisModule.exports" : `${main}()`);
  const served = /\bfetch\b/.test(source) && exported.get("default");
  const variables = topLevel.union(ofEntry);
  const tail = served ? withGlobals(SERVE, source, variables).replaceAll("__default", () => served) : "";
  const checks = zones?.edits(top) ?? [];
  for (const edit of checks.concat(described?.edits ?? []))
    if (edit[1] === top) edit[2] = withGlobals(edit[2], source, variables);
  return applyEdits(source, [[top, top, declarationsOf(undeclared, source)], ...edits, ...checks]) + keeper + tail;
}
