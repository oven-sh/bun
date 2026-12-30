// Makes one script of a program, and finds the files that `bun compile` would put next to it.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { GIVEN_DEFINES, GIVEN_LOADERS } from "./bunfig";
import {
  COMPUTES,
  contentsByAOT,
  contentsOf,
  hasUnknownName,
  listModules,
  READS,
  revealComputed,
  startsThread,
  type Contents,
  type Listing,
} from "./computed";
import { MACROS } from "./home";
import { bundlePages, pagesIn, type Pages } from "./html";
import { isProvided, LIMITS_FROM_DISK, replaceInCode } from "./library";
import {
  COMMON_JS_ENTRY,
  emulateLoader,
  exportsOf,
  hasThis,
  homeOf,
  isInModulePackage,
  LINK,
  nearest,
  packageOf,
  READS_DISK,
  returns,
  rewrite,
  TAKES_PRELOADS,
} from "./loader";
import { dataForDevelopment } from "./modules/development";
import { withOwnDirnames } from "./modules/dirnames";
import { storesThroughAlias, UNCOUNTED, withCountedMembers } from "./modules/enums";
import { MarkedNamespaces } from "./modules/exports";
import {
  assignsFields,
  DEFERS,
  define,
  File,
  hasComments,
  IMPORTS_MACRO,
  isTarget,
  isUnfinished,
  loaderFor,
  loaderOf,
  MAX_BLANK_DATA,
  MODE,
  NeedsBundler,
  readOf,
  READS_MODE,
  SOURCE_PHASE,
  transpile,
  UNDECIDED,
  WITH_MODE,
  withMarkedPhase,
  withoutInjected,
  withoutWrapper,
  WRAPPED,
} from "./modules/file";
import { reach, resolveName } from "./modules/graph";
import { linkModules } from "./modules/link";
import { errorOfImport, missingExports, withErrorsOfRequire } from "./modules/missing";
import {
  apartFrom,
  Exchange,
  freeNames,
  helpersOf,
  NAME,
  OF_REVEALER,
  renamedHelpers,
  spells,
  unusedName,
  usualNames,
  withUsualNames,
} from "./modules/names";
import { ModuleObjects } from "./modules/objects";
import { Order } from "./modules/order";
import { editsOfReceivers } from "./modules/receivers";
import { sectionsOf } from "./modules/sections";
import { caveatsOfModules, declaresReserved, showsLoader } from "./modules/signs";
import { bareNamesOf, isFollowedData, mayBeGivenPackage } from "./modules/subpaths";
import { behindVariables, leftByBranches } from "./modules/unreached";
import { bundleWithoutUnread } from "./modules/unread";
import { DeadZones } from "./modules/zones";
import { lastUpTo, Origins, OwnOrigins, shownPath } from "./origins";
import { mentions, statementsOf } from "./parse";
import { boundNames, children, useNames, type Node } from "./scope";
import { cutsOf, findInCode, hasComment, hasInCode, matchesInCode, testForCode } from "./skim";
import { applyEdits, ODD_NAMES, resolveAlone, respell, saysUseStrict, WITH, type Edit } from "./sloppy";
import { failOnMacro, ToolFailure } from "./tools";

/** Where the engine's program and its files are at run time. */
export const EMBEDDED = "/$bunfs/root/";
/** Loading one of these makes the queue of ticks, which changes when the first one runs. */
export const LOADS_STREAMS =
  /(module|require)\("(node:)?(crypto|fs|http[2s]?|net|stream(\/promises)?|tls|zlib)"\)|__compiled_node_stream/;
export const IMPORTS_STREAMS = "/* It imports streams. */";
/** Loading one of these gives all streams their operators. */
export const LOADS_OPERATORS =
  /(module|require|import)\("(node:)?(http[2s]?|stream(\/promises)?|zlib)"\)|__compiled_node_stream/;
export const IMPORTS_OPERATORS = "/* It imports operators. */";
/** It goes by the path, since the bundler loads files in any order. */
export const workerName = (file: string, entry: string) =>
  `static-worker-${Bun.hash(relative(dirname(entry), file))}.mjs`;

export interface Bundle {
  /** Without types, imports or exports. */
  source: string;
  /** The entry points of worker threads. */
  workers: string[];
  /** Those of pages are only for a browser. */
  assets: (Blob & { path: string; isOfPage?: boolean })[];
  /** Files that the program reads, and whether it needs more than their names. */
  data?: Map<string, boolean>;
  listed?: Listing[];
  /** The paths of the modules that the linker has taken. */
  inputs?: string[];
  /** Where its modules will differ from Bun's. */
  warnings?: string[];
  /** The warnings that only hold if the executable has one of these texts. */
  evidence?: Map<string, string[]>;
  /** Those that no file names. They are loaded by their paths. */
  addons?: string[];
  /** The shared libraries that addons may need. */
  libraries?: string[];
  origins: Origins;
  metafile?: Bun.BuildMetafile;
  /** As `cutsOf` gives them, if they are known. */
  cuts?: number[];
}

const HIDES_IMPORTS = new RegExp(
  `\\bcreateRequire(\\)?\\(| as )|\\b__require\\(|\\bmeta\\.require\\(|${COMPUTES.source}`,
);
/** AOT may find a worker here that `revealImports` has not. */
const HIDES_WORKERS =
  /\bnew [\w.]*Worker\d*\((?!"\/\$bunfs)|\bextends [\w.]*Worker\d*\b|\bWorker( as |: )(?!Worker\d)|= [\w.]*Worker;|\bWorker\d*\([^;]*\bpreload\b/;
/** Many names end in that word, and only this one can be the host's. */
const NAMES_WORKER = /\bWorker\d*\b(?<=(\.|[={,(:?|&]\s*|new |extends )Worker\d*)/;
const CODE_ASSET = /^\/\/ (.+\.[cm]?[jt]sx?)\nvar (\w+_default\d*) = "\/\$bunfs\//gm;
const OWN_REQUIRE = /\b(var|let|const|function) require\b|(?<![.\w$])require (\?\?|\|\|)?= /;
const THIS_FILE = /^(new URL\(|[\w.]*fileURLToPath\()?(import\.meta\.(url|path|filename)|__filename)\)?$/;
const THIS_DIRECTORY =
  /^(new URL\(.\.(\/[\w.-]*)?., *import\.meta\.url\)|(__dirname|import\.meta\.dir\w*) \+ .\/[\w.-]*.|[\w.]*pathToFileURL\(__filename\))(\.href)?$/;
const BESIDE =
  /^(?:new URL\((["'])(.+?)\1, *import\.meta\.url\)(?:\.href)?|(["'])(\..+?)\3|[\w.]*(?:join|resolve)\((?:__dirname|import\.meta\.dir\w*), *(["'])(.+?)\5\))$/;

const TAKES_REQUIRE = /\} ?= ?import\.meta(?![.\w])(?<=\brequire\s*(,[^{}]*)?\} ?= ?import\.meta)/;
const namesCode = (name: unknown) => typeof name === "string" && /^[\w@.#][^:]*$/.test(name) && !isBuiltin(name);
const META_REQUIRE = "import.meta.require";
/** The variable that is given that `require`, as in the output of a bundler, if it loads more than built-in modules. */
function holderOfRequire(source: string, value = META_REQUIRE) {
  const name = RegExp(`${RegExp.escape(value)}(?![\\w.(])(?<=([\\w$]+) ?= ?.{${value.length}})`).exec(source)?.[1];
  const calls = name && source.matchAll(RegExp(`(?<![\\w$.])${RegExp.escape(name)}\\(["']([^"']+)["']\\)`, "g"));
  if (calls && calls.some(([, wanted]) => namesCode(wanted))) return name;
}
const hidesImports = (source: string) =>
  HIDES_IMPORTS.test(source) || TAKES_REQUIRE.test(source) || !!holderOfRequire(source);

/** Spells out the imports that the bundler would not see. */
function revealImports(path: string, source: string, workers: string[], entry: string, isLinked: boolean) {
  // A package may be the output of a bundler, which has renamed `createRequire` or calls it in another chunk.
  const renamed = /\bcreateRequire as ([\w$]+)/.exec(source)?.[1];
  const maker = packageOf(path) && renamed;
  const importsRequire = packageOf(path) && /^import \{[^}]*\b__require\s*(,[^}]*)?\} from ["']\./m.test(source);
  const held = renamed && !maker && !renamed.endsWith("createRequire") ? `${renamed}(import.meta.url)` : META_REQUIRE;
  const holder = !isLinked && holderOfRequire(source, held);
  const takesRequire =
    TAKES_REQUIRE.test(source) && !OWN_REQUIRE.test(source) && !/\bexport ?\{[^}]*\brequire\b/.test(source);
  const hasOtherName = maker || importsRequire || holder || takesRequire;
  if (!hasOtherName && !/createRequire\)?\(|meta\.require\(|\bWorker\(/.test(source)) return source;
  const text = (n: Node) => source.slice(n.start, n.end);
  const holders = new Set<number>();
  const isHolder = (n: Node) => n.init && holders.has(n.start);
  const edits: Edit[] = [];
  const [all, checks]: Node[][] = [[], []];
  const starts: number[] = [];
  const collect = (n: Node) => {
    const first = n.source ?? n.arguments?.[0];
    if (
      n.init?.callee?.end - n.init?.start >= "createRequire".length ||
      isHolder(n) ||
      (maker && (n.init ?? n).callee?.name === maker) ||
      (first &&
        (n.type !== "CallExpression" ||
          /Literal|Binary/.test(first.type) ||
          n.callee.expressions ||
          /req/i.test((n.callee.callee ?? n.callee.property ?? n.callee).name)))
    )
      all.push(n);
    if (n.type === "ExpressionStatement" && n.expression.callee?.property?.name === "resolve")
      checks.push(n.expression);
    children(n).forEach(collect);
  };
  const exports: Node[] = [];
  for (const s of statementsOf(source)) {
    if (s.type === "ExportNamedDeclaration" && !s.source && !s.declaration?.id) exports.push(s);
    starts.push(s.start);
    // An inner one may share its name with a variable of the file, and a "let" is there to be replaced.
    const { kind, declarations = [] } = s.declaration ?? s;
    for (const { id, init, start } of holder && kind !== "let" ? declarations : [])
      if (id.name === holder && init && text(init) === held) holders.add(start);
    collect(s);
    for (const { id, init } of (takesRequire && s.declarations) || [])
      for (const p of (init?.meta && id.properties) || [])
        if (text(p) === "require") edits.push([p.start, p.end, "require: __takenRequire"]);
  }
  const makesRequire = (n?: Node) =>
    n?.type === "CallExpression" &&
    n.arguments.length === 1 &&
    (text(n.callee) === maker ||
      /^(\(0, ?)?((require|[\w.]*getBuiltinModule)\(.(node:)?module.\))?[\w.]*createRequire\)?$/.test(
        text(n.callee),
      )) &&
    (THIS_FILE.test(text(n.arguments[0])) || THIS_DIRECTORY.test(text(n.arguments[0])));
  const declaresRequire = (n: Node) => n.type === "VariableDeclarator" && (makesRequire(n.init) || isHolder(n));
  const requires = new Set(/import\.meta\.require\s*=[^=]/.test(source) ? [] : ["import.meta.require"]);
  const shadowed = new Map<number, Set<number>>();
  /** Minified code has many variables of each name. */
  const isShadowed = (callee: Node) =>
    !!callee.name &&
    shadowed
      .getOrInsertComputed(starts[lastUpTo(starts, callee.start)], start => {
        const [ours, uses] = [new Set(), [] as Node[]];
        const visit = (n: Node) => {
          if (declaresRequire(n)) ours.add(n.id.v);
          if (n.v && requires.has(n.name)) uses.push(n);
          children(n).forEach(visit);
        };
        visit(resolveAlone(statementsOf(source, start).next().value));
        return new Set(uses.filter(n => !ours.has(n.v)).map(n => n.start));
      })
      .has(callee.start);
  /** The bundler only follows a `require` that is not declared. */
  function undeclare(n: Node) {
    const specifiers = exports.flatMap(s => s.specifiers).filter(e => e.local.name === "require");
    const statement = exports.find(s => s.declaration?.declarations.includes(n));
    edits.push([n.start, n.end, `__createdRequire = ${statement || specifiers.length ? "require" : 0}`]);
    for (const e of specifiers) edits.push([e.start, e.end, `__createdRequire as ${text(e.exported)}`]);
    if (statement) edits.push([statement.end, statement.end, ";export { __createdRequire as require };"]);
  }
  for (const n of all.filter(n => declaresRequire(n) && n.id.name))
    n.id.name === "require" ? undeclare(n) : requires.add(n.id.name);
  for (const n of all) {
    const first: Node | undefined = n.type === "ImportExpression" ? n.source : n.arguments?.[0];
    // Only the bundler would take `bun:os` for `os`.
    if (!first || (/^bun:/.test(first.value) && !isBuiltin(first.value))) continue;
    if (holder && n.callee?.name === holder && !namesCode(first.value)) continue;
    if (startsThread(n, path, source)) {
      const named = BESIDE.exec(text(first));
      const file = /^(Bun\.main|process\.argv\[1\])$/.test(text(first))
        ? entry
        : THIS_FILE.test(text(first))
          ? path
          : named && resolve(dirname(path), named[2] ?? named[4] ?? named[6]);
      if (!file || !existsSync(file) || statSync(file).isDirectory()) continue;
      if (!workers.includes(file)) workers.push(file);
      edits.push([first.start, first.end, JSON.stringify(EMBEDDED + workerName(file, entry))]);
    } else if (text(n.callee ?? n) === "import.meta.require" && /^bun:/.test(first.value) && !isBuiltin(first.value))
      continue;
    else if (n.type === "CallExpression" && requires.has(text(n.callee)) && !isShadowed(n.callee))
      edits.push([n.callee.start, n.callee.end, "require"]);
    else if (importsRequire && n.callee?.name === "__require" && /^[\w@]/.test(first.value ?? ""))
      edits.push([n.callee.start, n.callee.end, "require"]);
    else if (makesRequire(n)) edits.push([n.start, n.end, "require"]);
  }
  // A package may make sure that another one is installed before it loads it.
  for (const {
    callee,
    arguments: [first, options],
    start,
    end,
  } of packageOf(path) ? checks : []) {
    const name = text(callee.object);
    if (!requires.has(name) || options || !namesCode(first?.value) || isShadowed(callee.object)) continue;
    if (source.includes(name + "(" + text(first)) && resolveName(first.value, path, true))
      edits.push([start, end, source.slice(start, end).replace(/./g, " ").replace(" ", "0")]);
  }
  // These would all mean the file's own variable of that name.
  const edited = applyEdits(source, edits);
  return isLinked || OWN_REQUIRE.test(edited)
    ? applyEdits(
        source,
        edits.filter(edit => !/^require$|__created/.test(edit[2])),
      )
    : edited;
}

const LARGE_FILE = 100_000;
/** AOT would take too long to say what a larger bundle has. */
export const MAX_ASKED_SOURCE = 16_000_000;
/** Below this, its answer takes a second or two. */
const MAX_CHEAP_SOURCE = 1_000_000;
const lacksExports = (source: string) =>
  !new Set(source.match(/(?<![\w$.])exports_\w+/g)).isSubsetOf(
    new Set(source.match(/exports_\w+(?= = (?!require_))/g)),
  );

/** What earlier attempts at a bundle have shown. */
export class Lessons {
  missing = new Set<string>();
  /** Sloppy files that the bundler would turn into modules. */
  wrapped = new Set<string>();
  /** Files with a `return` at the top level, which the bundler refuses behind a store to `exports`. */
  returning = new Set<string>();
  /** Files that a computed name may mean, but that cannot be bundled. */
  broken = new Set<string>();
  /** Scripts with names that the bundler refuses. */
  respelled = new Set<string>();
  /** The helpers of the bundler that had to give way to a variable near an `eval`. Later stages know them by name. */
  helpers = new Set<string>();
  takesNameOfWrapper = false;
  /** Modules that cannot be linked, and the statement that says so when one is loaded. */
  failing = new Map<string, string>();
  firstFailure?: Error;
  /** A file with `import defer`, which the bundler takes for any other import. */
  deferring?: string;
  hasAsked = false;
  contents?: Contents;
  bundled = new Set<string>();
  /** 2 for all guesses, 1 for those that fit a pattern, and 0 for none. */
  guesses = 2;
  /** Only the bundler goes by that export condition. */
  hasDevelopment = false;
  /** Those that only AOT has found. */
  workers: string[] = [];
  /** Likewise, the files that packages read. */
  data: string[] = [];
  /** Likewise, the addons that packages search their directories for. */
  addons: string[] = [];
  /** The packages that another one may be told to load, such as the driver of a database. */
  drivers?: string[];
  /** The files that the program has without those. */
  present = new Set<string>();
  /** Of the program's own files. */
  words?: Set<string>;
  /** The files that hide no imports and have no `eval`. Another attempt need not read them. */
  plain = new Set<string>();
  /** The files that count as having side effects (modules/cycles.ts), and what an earlier bundle had. */
  kept?: { paths: Set<string>; contents: Contents };
  /** Short files that export what they require, and the names that they do that by. */
  forwarding = new Map<string, string[]>();
  /** As in `Guesses`. */
  neighbors = new Set<string>();
  dotfiles = new Set<string>();
  /** The HTML files that the program imports. */
  pages?: Pages;
  constructor(
    public entries: string[],
    public assets: string[],
  ) {}
}
/** By the text of the manifest, which thousands of files may share. */
const withDevelopment = new Map<string, boolean>();
const hasDevelopment = (path: string) =>
  withDevelopment.getOrInsertComputed(nearest("package.json", path), manifest =>
    /"development":\s*["{]/.test(/"(ex|im)ports":.*/s.exec(manifest)?.[0] ?? ""),
  );
function resolveAsBun({ path: name, importer, kind }: Bun.OnResolveArgs) {
  try {
    const path = kind.startsWith("require")
      ? createRequire(importer).resolve(name)
      : Bun.resolveSync(name, dirname(importer));
    if (path[0] === "/" && hasDevelopment(path)) return { path };
  } catch {}
}

/** What another package may call that file. */
function namesInPackage(path: string) {
  const [name, inner] = [packageOf(path), path.split("/node_modules/").pop()!];
  if (!name) return [];
  const exported = nearest("package.json", homeOf(path) + "package.json")
    .matchAll(/"\.(\/[^"*]+)"\s*:/g)
    .map(([, key]) => name + key)
    .filter(other => [true, false].some(isRequired => resolveName(other, path, isRequired) === path));
  return [name, inner, inner.replace(/(\/index)?\.\w+$/, ""), ...exported];
}

/** The workers and the data, which are there although nothing loads them. */
function unloadedIn(contents: Contents, entries: string[]) {
  const loaded = new Set([...entries, ...contents.values().flatMap(list => list.map(({ file }) => file))]);
  return [...contents.keys().filter(path => !loaded.has(path) && existsSync(path))];
}

/** Whether a file of a package spells another package that it does not simply load. A bundle spells everything. */
function namesPackage(path: string, source: string) {
  const names = source.match(/(?<=(?<!\b(?:require\(|import\(?|from) ?)["'`])(@[\w.-]+\/)?\w[\w.-]*(?=["'`/])/g);
  const needed =
    nearest("package.json", path)
      .match(/"(d|peerD|optionalD)ependencies":[^}]*/g)
      ?.join() ?? "";
  return new Set(names)
    .values()
    .some(
      name =>
        name !== packageOf(path) &&
        !isBuiltin(name) &&
        (needed.includes(`"${name}"`) || source.length < LARGE_FILE) &&
        resolveName(name, path, true),
    );
}

/** Whether a file of a package may choose among addons: its own, or those of a package for each platform. */
function choosesAddon(path: string, source: string) {
  const home = homeOf(path);
  if (!home) return false;
  if (source.includes("__dirname") && ["prebuilds", "build/Release"].some(name => existsSync(home + name))) return true;
  return /\.node["'`]/.test(source) && /"optionalDependencies":[^}]*linux-/.test(nearest("package.json", home + "_"));
}

/** Edits the files that hide what they load or read, and collects that. */
class Revealer {
  workers: string[] = [];
  data = new Map<string, boolean>();
  /** Those of the data that a file is seen to read. */
  read = new Set<string>();
  listed = new Set<Listing>();
  guessed = new Set<string>();
  /** What only AOT can say may be in the executable, and whether that was assumed. */
  doubts = new Map<string, boolean>();
  needsNames = false;
  /** The files of packages that load whatever they are told to. */
  askers = new Set<string>();
  /** Whether AOT could find a name for one of them. */
  hasHints = false;
  /** Whether a package reads a file, perhaps in code that never runs. */
  hasData = false;
  /** The words that would bring in more files. */
  wishes = new Set<string>();
  constructor(
    private entry: string,
    private lessons: Lessons,
  ) {
    this.workers.push(...lessons.workers);
    for (const file of lessons.data) this.data.set(file, true);
    for (const file of lessons.addons) this.data.set(file, false);
  }

  #admits = (file: string, fits: boolean) => {
    const { guesses, broken, contents, bundled } = this.lessons;
    if (guesses <= +!fits || file === this.entry || broken.has(file)) return false;
    const isCertain = fits && file.includes("/node_modules/");
    if (!isCertain) this.doubts.set(file, fits);
    return (isCertain || (contents?.has(file) ?? (fits || bundled.has(file)))) && !!this.guessed.add(file);
  };
  #named(path: string, isRequired: boolean) {
    const { contents, bundled } = this.lessons;
    const names = contents?.get(path)?.flatMap(({ name, kind }) => (kind === "import-statement" ? [] : name)) ?? [];
    if (contents) names.push(...bareNamesOf(path, contents, isRequired));
    if (path.includes("/node_modules/")) return names;
    this.needsNames = true;
    for (const file of contents?.keys() ?? []) if (!bundled.has(file)) names.push(`./${relative(dirname(path), file)}`);
    return names;
  }
  addWorker = (file: string) => {
    if (!this.workers.includes(file)) this.workers.push(file);
    return EMBEDDED + workerName(file, this.entry);
  };
  reveal(path: string, source: string, isLinked = false) {
    return apartFrom(source, OF_REVEALER).around(source, text => this.#reveal(path, text, isLinked));
  }
  #reveal(path: string, source: string, isLinked: boolean) {
    const { entry, workers, data } = this;
    let hasNames: boolean | undefined;
    this.hasHints ||= !packageOf(path) && source.includes("require.resolve(");
    this.needsNames ||=
      !!packageOf(path) && /\bmeta\.(dir|url(?<!Require\)?\(import\.meta\.url))/.test(source) && READS.test(source);
    this.needsNames ||= choosesAddon(path, source);
    return revealComputed(path, revealImports(path, source, workers, entry, isLinked), {
      entry,
      isLinked,
      assets: [...this.lessons.assets, ...this.lessons.data.filter(file => packageOf(file) === packageOf(path))],
      addons: this.lessons.addons.filter(file => homeOf(file) === homeOf(path)),
      admits: this.#admits,
      admitsAddon: file => ((this.needsNames = true), !!this.lessons.contents?.get(path)?.some(i => i.file === file)),
      addWorker: this.addWorker,
      embed: (file, hasContents) => (this.read.add(file), data.set(file, data.get(file) || hasContents)),
      listed: this.listed,
      neighbors: this.lessons.neighbors,
      dotfiles: this.lessons.dotfiles,
      named: (isRequired = false) => this.#named(path, isRequired),
      admitsData: (file, isLikely) => {
        this.hasData = true;
        this.needsNames ||= !isLikely;
        return this.lessons.contents?.has(file) ?? isLikely;
      },
      drivers: (wanted, isRequired) => {
        const { drivers = [], present } = this.lessons;
        this.askers.add(path);
        this.hasHints ||= /^[\w@]/.test(wanted) || (hasNames ??= namesPackage(path, source));
        // A package may have a second copy of itself for the other kind of load.
        return drivers.filter(name => name !== packageOf(path) && present.has(resolveName(name, path, isRequired)!));
      },
      isFollowed: file => isFollowedData(file, this.lessons.contents),
      isSpelled: word => (this.wishes.add(word), !!this.lessons.words?.has(word)),
      found:
        this.lessons.contents
          ?.get(path)
          ?.flatMap(i => (i.kind === "import-statement" || isBuiltin(i.name) ? [] : i.file)) ?? [],
    });
  }
}

const SOURCE_HELPERS = `
function __moduleSource(path) {
  const fs = __module("node:fs"), file = "${EMBEDDED}" + path.slice(2);
  const isData = path.startsWith("data:application/wasm;base64,");
  if (!isData && !(path.startsWith("./") && fs.existsSync(file)))
    throw Object.assign(new Error("Cannot load '" + path + "': it isn't in this executable."), { code: "ERR_MODULE_NOT_FOUND" });
  return ((__moduleSource.made ??= {})[path] ??= new globalThis.WebAssembly.Module(isData ? globalThis.Buffer.from(path.split(",")[1], "base64") : fs.readFileSync(file)));
}
async function __laterSource(path) {
  const name = \`\${path}\`;
  const file = name.startsWith("file:///") ? decodeURIComponent(name.slice(7)) : name;
  return __moduleSource(file.startsWith("${EMBEDDED}") ? "./" + file.slice(${EMBEDDED.length}) : file);
}
`;
/** The parser does not know these imports, for which the bundler has embedded the files. */
function withoutSourcePhase(source: string) {
  const edits = Array.from(findInCode(source, SOURCE_PHASE), ({ 0: found, 1: name, 2: path, index }): Edit => [
    index,
    index + found.length,
    name ? `const ${name} = __moduleSource(${path})` : "__laterSource",
  ]);
  return edits.length ? applyEdits(source, edits) + SOURCE_HELPERS : source;
}
const OF_SOURCE_PHASE = /__(?:module|later)Source\b/g;
/** The bundler puts the name of a file in a block comment if it is not ASCII. Later stages look for the usual one. */
function withLineComments(source: string, { inputs }: Bun.BuildMetafile) {
  if (!/[^ -~]/.test(Object.keys(inputs).join())) return source;
  const blocks = findInCode(source, /^\/\* (.+) \*\/$/gm).filter(([, name]) => Object.hasOwn(inputs, name));
  return applyEdits(
    source,
    Array.from(blocks, ({ 0: found, 1: name, index }) => [index, index + found.length, "// " + name]),
  );
}
const helperIn = (helpers: string, name: string) => RegExp(`^var (${name}\\d*) = `, "m").exec(helpers)?.[1];
/** The bundler has other helpers for a file that is required in a `try`, and `emulateLoader` has one for all. The source map stays true. */
function withOneWrapper(source: string) {
  const helpers = helpersOf(source);
  let files = source.slice(helpers.length);
  const [own, retry, once] = ["__commonJS", "__commonJSRetry", "__importOnce"].map(name => helperIn(helpers, name));
  if (!retry) return source;
  const plain = own ?? unusedName("__commonJS", files);
  files = replaceInCode(files, RegExp(`${retry}(?<=^var \\S+ = ${retry})(?=\\()`, "gm"), () =>
    plain.padStart(retry.length),
  );
  if (once)
    files = replaceInCode(files, RegExp(`\\b${once}\\((require_${NAME.source})\\)`, "g"), (all, name) =>
      `${name}()`.padEnd(all.length),
    );
  const wrapper = `var ${plain} = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);`;
  const replace = (all: string) => (own ? "" : wrapper) + all.replace(/.+/g, "");
  return rewrite(helpers, /^var __commonJSRetry\d* = [^]*?^\};/m, replace) + files;
}
/** Whether that one has to take another name, which later stages do not know. The linker's keeps its own. */
function takesNameOfWrapper(source: string, helpers = helpersOf(source)) {
  return (
    !!helperIn(helpers, "__commonJSRetry") && !helpers.includes("var __commonJS = ") && spells(source, "__commonJS")
  );
}
/** Under `"type": "module"`, the bundler gives blank data the value `undefined`, which no text or path is. The source map stays true. */
function withBlankData(source: string, { inputs }: Bun.BuildMetafile) {
  const names = Object.entries(inputs).flatMap(([name, { bytes, format }]) =>
    format || bytes > MAX_BLANK_DATA || /\.(json|md|markdown|[cm]?[jt]sx?)$/.test(name) ? [] : RegExp.escape(name),
  );
  if (!names.length) return source;
  const before = `\\n// (?:${names.join("|")})\\n(?:[^\`\\n]+\\n)*?[^\`\\n]*(?:default\\d*|module\\.exports) = `;
  return replaceInCode(source, RegExp(`undefined(?=;\\n)(?<=${before}undefined)`, "g"), () => "{}");
}
function defersImports(path: string, text: string) {
  if (!text.includes("defer") || text.search(DEFERS) < 0) return false;
  try {
    return hasInCode(new Bun.Transpiler({ loader: loaderOf(path), ...MACROS }).transformSync(text), DEFERS);
  } catch {
    return false;
  }
}
function withEnums(source: string, metafile: Bun.BuildMetafile) {
  const sections = source.includes(UNCOUNTED) ? sectionsOf(source, metafile) : [];
  return applyEdits(
    source,
    sections.map(({ path, start, end }) => [start, end, withCountedMembers(source.slice(start, end), path)]),
  );
}

const FORWARDS = /\bmodule\.exports\s*=\s*require\(\s*["'`]([^"'`]+)/g;
const NAMED_IMPORT = /\b(?:im|ex)port\s*\{(?![^}]*\bdefault\b)[^}]*\}\s*from\s*["'][^"']*["']/g;
/** The bundler puts the file that one of those requires in its place. If that is an ES module, the default is then not the namespace. */
function forwardersOfModules(metafile: Bun.BuildMetafile, { forwarding }: Lessons) {
  const formatOf = (path = "") => metafile.inputs[relative("", path)]?.format;
  const couldTell = (target: string) =>
    contentsOf(metafile)
      .entries()
      .some(([from, list]) =>
        list.some(
          ({ name, file, kind }) =>
            file === target &&
            kind !== "require-call" &&
            forwarding.has(resolveName(name, from)!) &&
            RegExp(`["'\`]${RegExp.escape(name)}["'\`]`).test(readFileSync(from, "utf8").replace(NAMED_IMPORT, "")),
        ),
      );
  return forwarding.entries().flatMap(([path, names]) => {
    const targets = formatOf(path) ? [] : names.flatMap(name => resolveName(name, path, true) ?? []);
    return targets.some(target => formatOf(target) === "esm" && couldTell(target)) ? [path] : [];
  });
}

async function bundle(entry: string, assetNaming: string | undefined, lessons: Lessons): Promise<Bundle> {
  const keepMissing = ({ path, importer, kind }: Bun.OnResolveArgs) => {
    if (lessons.missing.has(`${importer} ${path} ${kind}`)) return { path, external: true };
    if (kind === "require-call" && lessons.missing.has(`${importer} ${path} async`))
      return { path, namespace: "async" };
  };
  // The manifest does not count for a file that a plugin resolves.
  const keepEffects = ({ path: name, importer, kind }: Bun.OnResolveArgs) => {
    const { paths, contents } = lessons.kept!;
    const known = contents.get(importer)?.find(i => i.name === name && i.kind === kind && contents.has(i.file));
    const path = known?.file ?? (importer[0] === "/" && resolveName(name, importer, kind.startsWith("require")));
    if (path && paths.has(path)) return { path };
  };
  const refuseAsync = ({ path }: Bun.OnLoadArgs) => {
    const message = `require() async module "${path}" is unsupported. use "await import()" instead.`;
    const contents = `const error = new TypeError(${JSON.stringify(message)}); error.code = "ERR_REQUIRE_ASYNC_MODULE"; throw error; export {};`;
    return { contents, loader: "js" } as const;
  };
  const revealer = new Revealer(entry, lessons);
  const { guessed, doubts, workers, data } = revealer;
  const [earlier, edited] = [new Map<string, Origins>(), new Map<string, string>()];
  // The bundler would take a script without a known extension for an asset.
  const isBare = !/\.([cm]?[jt]sx?|html)$/.test(entry);
  const filter = RegExp((isBare ? "^" + RegExp.escape(entry) + "$|" : "") + "\\.[cm]?[jt]s$");
  const setup = (build: Bun.PluginBuilder) =>
    void build.onLoad({ filter }, async ({ path }) => {
      if (lessons.failing.has(path)) return { contents: lessons.failing.get(path)!, loader: "js" };
      const isChanged = lessons.respelled.has(path) || lessons.returning.has(path) || lessons.wrapped.has(path);
      if (lessons.plain.has(path) && !isChanged) return;
      const text = await Bun.file(path).text();
      if (defersImports(path, text)) lessons.deferring = path;
      const forwarded = text.length < LARGE_FILE ? Array.from(text.matchAll(FORWARDS), match => match[1]) : [];
      if (forwarded.length) lessons.forwarding.set(path, forwarded);
      const hidesHelper = lessons.helpers.values().some(name => text.includes(name)) && /\beval\s*\(/.test(text);
      const original =
        (lessons.respelled.has(path) || hidesHelper ? respell : String)(
          lessons.returning.has(path)
            ? `${text.replace(/^(#!.*\n)?/, "$&(() => {")}\n})(Object(exports));`
            : File.withFormatKept(path, withoutWrapper(text)),
          lessons.helpers,
        ) + (lessons.wrapped.has(path) ? "\n;Object(exports);" : "");
      const unchanged =
        original !== text || (isBare && path === entry)
          ? ({ contents: original, loader: loaderOf(path) } as const)
          : undefined;
      if (!hidesImports(original)) {
        if (!unchanged && !text.includes("eval")) lessons.plain.add(path);
        return unchanged;
      }
      try {
        // With Bun as its target, the transpiler would escape the raw strings of a tag.
        // The bundler replaces "import.meta.env" itself, or it would take its NODE_ENV for the mode. That only has a default.
        const options = {
          loader: "ts",
          define: {
            "process.browser": "false",
            "import.meta.env": "import.meta.env",
            ...(GIVEN_DEFINES["import.meta.env"] ? {} : { "import.meta.env.NODE_ENV": `process.env.${MODE}` }),
            ...GIVEN_DEFINES,
          },
        } as const;
        const typed = loaderOf(path) === "js" ? undefined : transpile(path, original, options);
        const source = typed ? withoutInjected(typed.text) : original;
        const contents = revealer.reveal(path, source);
        if (typed && contents !== source) earlier.set(typed.map.sources[0], typed);
        if (contents !== source) return (edited.set(path, contents), { contents, loader: "js" });
      } catch (error) {
        // The bundler has the last word on syntax.
        if (!/^(SyntaxError|BuildMessage|AggregateError)$/.test((error as Error).name)) throw error;
      }
      return unchanged;
    });
  const { success, outputs, logs, metafile } = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    format: "esm",
    env: "disable",
    define,
    ...WITH_MODE,
    loader: GIVEN_LOADERS,
    publicPath: EMBEDDED,
    naming: { asset: assetNaming },
    ...MACROS,
    sourcemap: "external",
    metafile: true,
    plugins: [
      { name: "reveal imports", setup },
      ...(lessons.pages ? [lessons.pages.plugin] : []),
      {
        name: "workers by their suffix",
        setup: build =>
          void build
            .onResolve({ filter: /^\..*\?(.*&)?worker(&|$)/ }, ({ path, importer }) => {
              const file = resolveName(path.split("?")[0], importer);
              if (file) return { path: revealer.addWorker(file), namespace: "worker" };
            })
            .onLoad({ filter: /./, namespace: "worker" }, ({ path }) => ({
              contents: `export default function WorkerWrapper(options) { return new Worker(${JSON.stringify(path)}, options); }`,
              loader: "js",
            })),
      },
      {
        name: "missing files",
        setup: build =>
          void (
            lessons.missing.size &&
            build.onResolve({ filter: /./ }, keepMissing).onLoad({ filter: /./, namespace: "async" }, refuseAsync)
          ),
      },
      { name: "cycles", setup: build => void (lessons.kept && build.onResolve({ filter: /./ }, keepEffects)) },
      {
        name: "conditions",
        setup: build => void (lessons.hasDevelopment && build.onResolve({ filter: /^[^./]/ }, resolveAsBun)),
      },
    ],
    throw: false,
  });
  if (success) {
    const pages = new Set([...(lessons.pages?.manifests.keys() ?? []), ...pagesIn(metafile!, entry)]);
    if (pages.size > (lessons.pages?.manifests.size ?? 0)) {
      lessons.pages = await bundlePages(pages, entry, EMBEDDED);
      return bundle(entry, assetNaming, lessons);
    }
    const output = withLineComments((await outputs[0].text()).replace(/\n\/\/# debugId=\w+\n$/, ""), metafile!);
    lessons.deferring ??= logs.find(log => log.message.startsWith("Bundling deferred imports"))?.position?.file;
    const plain = withEnums(lessons.deferring ? withMarkedPhase(output) : output, metafile!);
    const unified = withOneWrapper(withBlankData(plain, metafile!));
    const source = apartFrom(unified, OF_SOURCE_PHASE).around(unified, withoutSourcePhase);
    const usual = withUsualNames(source);
    lessons.takesNameOfWrapper = takesNameOfWrapper(plain);
    const learned = () => lessons.wrapped.size + lessons.helpers.size + +lessons.hasDevelopment;
    const [inputs, before] = [Object.entries(metafile!.inputs), learned()];
    for (const [name] of renamedHelpers(plain)) if (!spells(plain, name + "_")) lessons.helpers.add(name);
    let isLacking: boolean | undefined;
    const unwrapped = new Set(source.matchAll(/\/\/ (?<=^...)(.+)(?=\n(?!var require_))/gm).map(match => match[1]));
    const hasWith = hasInCode(source, WITH);
    for (const [name, { format }] of inputs) {
      const path = resolve(name);
      lessons.hasDevelopment ||= hasDevelopment(path);
      if (hasWith && format === "esm" && isScriptByWith(path)) lessons.wrapped.add(path);
      if (format !== "cjs" || !unwrapped.has(name)) continue;
      const text = await Bun.file(path).text();
      // The bundler does not declare the object of a file whose exports it has made variables, unless another file needs it.
      if (
        !saysUseStrict(text) ||
        (/\bmodule\.exports(?![.\w]| ?=(?!=))/.test(text) && (isLacking ??= lacksExports(usual)))
      )
        lessons.wrapped.add(path);
    }
    for (const path of new Order(usual, metafile!, entry).unwrapped) lessons.wrapped.add(path);
    for (const path of forwardersOfModules(metafile!, lessons)) lessons.wrapped.add(path);
    const graph = contentsOf(metafile!);
    let findsMore = false;
    const hidesWorkers = source.length < MAX_ASKED_SOURCE && NAMES_WORKER.test(source) && HIDES_WORKERS.test(source);
    const isCheap = source.length < MAX_CHEAP_SOURCE;
    const linked = inputs
      .flatMap(([name]) => (name.endsWith(".node") && existsSync(name) ? [readFileSync(name)] : []))
      .filter(addon => addon.includes("$ORIGIN"));
    const hasLibraries = linked.length > 0;
    revealer.needsNames ||= hasLibraries || (isCheap && revealer.hasData);
    const hasHintsAbove = () =>
      !lessons.hasAsked &&
      source.length < MAX_ASKED_SOURCE &&
      revealer.askers.values().some(path => mayBeGivenPackage(path, graph));
    revealer.needsNames ||=
      revealer.askers.size > 0 &&
      (revealer.hasHints || isCheap || hasHintsAbove()) &&
      /(\b__require|\bimport|__(require|import)Own\d*)\((?!"[^"]*"\))/.test(usual);
    if (!lessons.hasAsked && (revealer.needsNames || doubts.size || hidesWorkers)) {
      lessons.hasAsked = true;
      lessons.bundled = new Set(inputs.map(([name]) => resolve(name)));
      const adds = revealer.needsNames || doubts.entries().some(([file, fits]) => fits || !lessons.bundled.has(file));
      if (hidesWorkers || (adds && source.length < MAX_ASKED_SOURCE))
        lessons.contents = await contentsByAOT(lessons.entries);
      for (const path of lessons.contents ? unloadedIn(lessons.contents, lessons.entries) : [])
        if (lessons.contents!.data!.has(path))
          packageOf(path) && (path.endsWith(".node") ? lessons.addons : lessons.data).push(path);
        else if (hidesWorkers && /\.[cm]?[jt]sx?$/.test(path)) lessons.workers.push(path);
      // The copy of an asset would not find its imports.
      for (const [, name, variable] of hidesWorkers ? source.matchAll(CODE_ASSET) : [])
        if (RegExp(`Worker\\d*\\(${variable}\\b`).test(source) && existsSync(name)) lessons.workers.push(resolve(name));
      findsMore =
        !!lessons.contents ||
        lessons.workers.length > 0 ||
        doubts.entries().some(([file, fits]) => !fits && lessons.bundled.has(file));
    }
    const own = [...graph.keys().filter(path => !path.includes("/node_modules/") && existsSync(path))];
    if (revealer.askers.size && !lessons.drivers) {
      const scripts = new Set(inputs.flatMap(([name, { format }]) => (format === "cjs" ? resolve(name) : [])));
      const asked = own.flatMap(path => (lessons.contents ?? graph).get(path) ?? []);
      // Any other ES module would lose its tree shaking.
      const names = asked.flatMap(({ name, file, kind }) =>
        /^[\w@]/.test(name) && file.includes("/node_modules/") && (kind !== "import-statement" || scripts.has(file))
          ? name
          : [],
      );
      // The program has these paths anyway.
      for (const { file, kind } of asked) if (kind === "require-resolve" && graph.has(file)) names.push(file);
      lessons.present = new Set([...graph.keys(), ...(lessons.contents?.keys() ?? []), ...lessons.entries]);
      lessons.drivers = [...new Set([...names, ...lessons.entries.slice(1).flatMap(namesInPackage)])];
      findsMore ||= lessons.drivers.some(name => revealer.askers.values().some(path => packageOf(path) !== name));
    }
    if (revealer.wishes.size && !lessons.words) {
      const texts = await Promise.all(
        own.filter(path => /\.([cm]?[jt]sx?|json)$/.test(path) || path === entry).map(path => Bun.file(path).text()),
      );
      lessons.words = new Set(
        texts
          .map(text => text.replace(/\b(toLocale\w+|localeCompare)\b/g, ""))
          .flatMap(text => text.match(/(?<=["'`])[\w-]+(?=["'`])|[A-Z]?[a-z]{4,}/g) ?? [])
          .map(word => word.toLowerCase()),
      );
      findsMore ||= !lessons.words.isDisjointFrom(revealer.wishes);
    }
    if (findsMore || learned() > before) return bundle(entry, assetNaming, lessons);
    const importsOf = (path: string) =>
      graph.get(path)?.flatMap(i => (i.kind === "import-statement" ? i.file : [])) ?? [];
    if (!reach([entry], importsOf).isDisjointFrom(lessons.failing)) throw lessons.firstFailure;
    // With an imported page, `outputs[0].sourcemap` is another output.
    const map = outputs.find(o => o.path === `${outputs[0].path}.map`)!;
    const origins = Object.assign(new Origins(source, await map.json()), { earlier });
    for (const [name, { format }] of inputs) if (format === "cjs") origins.commonJS.add(shownPath(name));
    const assets = outputs.filter(o => o.kind === "asset").concat(lessons.pages?.files ?? []);
    const libraries = [...(lessons.contents?.data ?? [])].filter(path => hasLibraries && /\.so[.\d]*$/.test(path));
    for (const path of libraries)
      if (!revealer.read.has(path) && linked.some(addon => addon.includes(basename(path)))) data.delete(path);
    const listed = [...revealer.listed];
    listModules(listed, data, graph.keys(), entry);
    return { source, workers, assets, data, listed, addons: lessons.addons, libraries, origins, metafile };
  }
  failOnMacro(logs);
  const failure = new AggregateError(logs, logs.map(log => log.message).join("\n"));
  const count = () =>
    lessons.missing.size + lessons.broken.size + lessons.respelled.size + lessons.failing.size + lessons.returning.size;
  const before = count();
  const respelled = new Set(lessons.respelled);
  for (const { level, message, position, specifier, importKind } of logs as ResolveMessage[]) {
    if (level !== "error" || !position) continue;
    const { file, offset, length } = position;
    // These fail when they run, as they do in Bun.
    if (/^(require|dynamic)/.test(importKind)) lessons.missing.add(`${file} ${specifier} ${importKind}`);
    else if (message.startsWith("Top-level return") && position.lineText.includes("exports"))
      lessons.returning.add(file);
    else if (message.startsWith("This require call is not allowed")) {
      const bytes = Buffer.from(edited.get(file) ?? (await Bun.file(file).text()));
      lessons.missing.add(`${file} ${bytes.subarray(offset + 1, offset + length - 1)} async`);
    } else if (file !== entry && (specifier || /^(No matching export|Ambiguous import)/.test(message))) {
      const error = specifier ? errorOfImport(specifier, file, entry) : `new SyntaxError(${JSON.stringify(message)})`;
      const cause = lessons.failing.get(resolve(/ in "(.*?)"/.exec(message)?.[1] ?? ""));
      lessons.failing.set(file, cause ?? `throw ${error}; export {};`);
      lessons.firstFailure ??= failure;
    } else if (/\.c?js$/.test(file) && !respelled.has(file)) lessons.respelled.add(file);
    else if (guessed.has(file)) lessons.broken.add(file);
  }
  if (count() === before && guessed.size) lessons.guesses--;
  else if (count() === before) throw lessons.firstFailure ?? failure;
  return bundle(entry, assetNaming, lessons);
}

/** Whether it mentions those of the function around it. */
const hasArguments = (n: Node): boolean =>
  n.name === "arguments" ||
  (!/^Function/.test(n.type) && children(n).some(c => (n.computed || c !== (n.property ?? n.key)) && hasArguments(c)));
/** Bun runs such a file as it stands, as a module. */
const MARKED = /^(#!.*\n)?\/\/ @bun\b(?!.*@bun-cjs)/;
const OF_MODULE = /^(import|export)(?![\w$(])|\bimport\.meta\b/gm;
/** A `with` makes a file CommonJS for Bun, but not for the bundler. */
function isScriptByWith(path: string) {
  const text = path.endsWith(".js") && existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!/(?<![.\w$])with\s*\(/.test(text)) return false;
  try {
    const code = new Bun.Transpiler({ loader: "jsx", trimUnusedImports: false, ...MACROS }).transformSync(text);
    return hasInCode(code, WITH) && !hasInCode(code, OF_MODULE);
  } catch (error: any) {
    failOnMacro(error.errors ?? [error]);
    // The bundler has been given another text.
    return false;
  }
}
/** The errors of the transpiler call every file "input". */
function transpileEntry(entry: string, text: string, options: Bun.TranspilerOptions) {
  try {
    return transpile(entry, text, options);
  } catch (error: any) {
    const errors: BuildMessage[] = error.errors ?? [error];
    if (!errors.every(({ position }) => position)) throw error;
    throw new Error(
      errors.map(({ message, position: at }) => `${message}\n  in ${entry}:${at!.line}:${at!.column}`).join("\n"),
    );
  }
}
/** The entry, if it can do without the bundler. */
async function transpileAlone(entry: string, open: boolean) {
  const loader = loaderOf(entry) === "js" ? "jsx" : loaderOf(entry);
  const options = { loader, target: "bun", inline: true, trimUnusedImports: false, define } as const;
  const transpiler = new Bun.Transpiler(options);
  const text = await Bun.file(entry).text();
  if (text.length > 10 * LARGE_FILE && HIDES_IMPORTS.test(text)) return;
  // The transpiler looks for a macro from the working directory.
  if (dirname(entry) !== process.cwd() && text.includes("macro") && IMPORTS_MACRO.test(text)) return;
  const isOdd = /\.c?js$/.test(entry) && text.length < LARGE_FILE && ODD_NAMES.test(text);
  const origins = transpileEntry(entry, isOdd ? respell(text) : text, options);
  const alone = origins.text;
  const mayBeScript =
    !/\.m[jt]s$/.test(entry) &&
    !hasInCode(alone, OF_MODULE) &&
    (/\.c[jt]s$/.test(entry) || !isInModulePackage(entry) || hasInCode(alone, WITH));
  const isMarked = MARKED.test(text);
  const needsBundler =
    (alone.includes("import.source(") && hasInCode(alone, SOURCE_PHASE)) ||
    (alone.includes("defer") && hasInCode(alone, DEFERS)) ||
    loader === "tsx" ||
    WRAPPED.test(text) ||
    File.withFormatKept(entry, text) !== text ||
    isUnfinished(alone) ||
    assignsFields(entry, alone) ||
    (/^export\b/m.test(alone) &&
      /(?<!\.)\bthen\b/.test(alone) &&
      statementsOf(alone)
        .flatMap(exportsOf)
        .some(([name]) => name === "then")) ||
    hidesImports(withoutInjected(alone)) ||
    HIDES_WORKERS.test(alone) ||
    declaresReserved(alone) ||
    /\b(require\.main|mainModule)\.require\b/.test(alone) ||
    (mayBeScript && /\b(require\.main|process\.mainModule)\b/.test(alone)) ||
    /\bvar __(dir|file)name = "/.test(alone) ||
    ((open || mayBeScript || /^module\.exports\b/m.test(alone)) &&
      /(?<![.\w$])(module|exports|__dirname|__filename)\b(?! (?!in)[a-z])/.test(alone)) ||
    transpiler.scanImports(alone).some(i => !isBuiltin(i.path) || i.kind !== "import-statement") ||
    // That leaves out an import() whose name has an escape.
    hasInCode(alone, /\bimport\(["'`][^"'`\\\n]*\\/g) ||
    // Last, since it parses all of the file.
    (mayBeScript &&
      (!isMarked || alone.length < LARGE_FILE) &&
      statementsOf(alone).some(s => returns(s) || hasArguments(s) || (!isMarked && hasThis(s))));
  const isScript = mayBeScript && (/\.c[jt]s$/.test(entry) || hasInCode(alone, WITH));
  if (isScript || (mayBeScript && saysUseStrict(origins.map.sourcesContent?.[0] ?? "")))
    origins.commonJS.add(shownPath(origins.map.sources[0]));
  return needsBundler ? undefined : load({ source: alone, workers: [], assets: [], origins }, entry, isScript);
}

const EMBEDDED_DATABASE = /\bimport\.meta\.require\(("\/\$bunfs\/[^"]*"), \{ type: "sqlite" \}\)\.db\b/g;
const IMPORTED_DATABASE = /\bimport [\w$\s,*{}]+ from "[./][^"]*" with \{ type: "sqlite" \};/g;
/** As in AOT, an embedded database is read into memory, and another is found from the working directory. */
function openDatabases(source: string) {
  if (!source.includes('{ type: "sqlite" }')) return source;
  const open = (args: string) => `new (__module("bun:sqlite").Database)(${args})`;
  const [edits, opened] = [[] as Edit[], new Map<string, string>()];
  for (const { 0: found, 1: path, index } of findInCode(source, EMBEDDED_DATABASE))
    edits.push([index, index + found.length, open(`__module("node:fs").readFileSync(${path})`)]);
  for (const { 0: found, index } of findInCode(source, IMPORTED_DATABASE)) {
    const { specifiers, source: from } = statementsOf(found).next().value;
    const [path, list] = [join(from.value), [] as string[]];
    const db = opened.get(path) ?? `__importedDatabase${opened.size}`;
    if (!opened.has(path)) list.push(`${db} = ${open(`${JSON.stringify(from.value)}, { readwrite: true }`)}`);
    opened.set(path, db);
    for (const { type, local } of specifiers)
      list.push(`${local.name} = ${type === "ImportNamespaceSpecifier" ? `{ db: ${db}, default: ${db} }` : db}`);
    edits.push([index, index + found.length, list.map(text => `var ${text};`).join(" ") + found.replace(/.+/g, "")]);
  }
  return applyEdits(source, edits);
}

const filesIn = ({ metafile }: Bundle) =>
  new Set(
    Object.values(metafile!.outputs).flatMap(({ inputs, entryPoint = [] }) => Object.keys(inputs).concat(entryPoint)),
  );
function load(printed: Bundle, entry: string, isScript = false, lessons?: Lessons, options?: FlattenOptions) {
  const names = printed.origins.names();
  for (const name of lessons?.helpers ?? []) names.set(name + "_", name);
  useNames(names);
  const exchange = (printed.metafile ? usualNames : freeNames)(printed.source);
  const separate = withOwnDirnames(printed.origins, printed.metafile);
  const origins = exchange.inTextOf(separate);
  const bundle = { ...printed, source: origins.text, origins };
  const zones = bundle.metafile && new DeadZones(bundle.source, bundle.origins);
  const objects = bundle.metafile && new ModuleObjects(bundle.source, bundle.metafile, entry, lessons);
  const marks =
    bundle.metafile &&
    MarkedNamespaces.of(bundle.source, bundle.metafile, !!options?.allowCodeFromDisk, options?.sealed);
  let source = openDatabases(emulateLoader(bundle, entry, isScript, editsOfReceivers(bundle), zones, objects, marks));
  if (bundle.metafile)
    source = bundleWithoutUnread(new Order(source, bundle.metafile, entry).corrected, bundle.metafile);
  // The later stages know the bundler's spelling.
  source = source.replace(/^var \{require\}=import\.meta;/, "var require = import.meta.require;");
  source = withErrorsOfRequire(source, entry, bundle.metafile);
  const pieces = exchange.in(source).split(LINK);
  source = pieces.join("");
  let at = 0;
  const marked = pieces.slice(0, -1).flatMap(({ length }) => [...statementsOf(source, (at += length), at + 1)]);
  return {
    ...printed,
    source,
    origins: separate,
    ...(objects?.unwrapped.length ? { unwrapped: objects.unwrapped } : {}),
    links: marked.filter((s, n) => /^(Import|Export)/.test(s.type) && s.start !== marked[n - 1]?.start),
  };
}
const withLinks = (bundle: Bundle) => ({
  ...bundle,
  links: [...statementsOf(bundle.source).filter(s => /^(Import|Export)/.test(s.type))],
});

export interface FlattenOptions {
  /** The path of the entry at run time. */
  script: string;
  assetNaming?: string;
  allowCodeFromDisk?: boolean;
  sealed?: boolean;
  otherEntries?: string[];
  assets?: string[];
  without?: string[];
  /** The real paths of the files that the build is going to replace. */
  replaced?: string[];
}
function refuseToReplace(inputs: string[], { replaced }: FlattenOptions) {
  const path = replaced?.length && inputs.find(path => replaced.includes(resolve(path)));
  if (path) throw new ToolFailure(`the output would overwrite "${relative("", path)}"`);
}
async function link(
  entry: string,
  options: FlattenOptions,
  lessons: Lessons,
  { source = "", metafile }: Partial<Bundle>,
) {
  const [revealer, assets] = [new Revealer(entry, lessons), [...(lessons.pages?.files ?? [])]];
  const bundled: Contents = metafile ? contentsOf(metafile) : new Map();
  const manifests = new Map(lessons.pages?.manifests);
  const kept = new Set(
    Object.values(metafile?.outputs ?? {}).flatMap(({ inputs }) => Object.keys(inputs).map(name => resolve(name))),
  );
  const stemOf = (name: string) => name.replace(/\d+$/, "");
  const declared = new Set(
    statementsOf(source)
      .flatMap(s => s.declarations ?? [s])
      .flatMap((d: Node) => boundNames(d.id).map(id => stemOf(id.name))),
  );
  const { origins, names, inputs, renamed } = await linkModules({
    entry,
    script: options.script,
    hasAssets: lessons.assets.length > 0,
    forwarding: lessons.forwarding,
    runsDisk: !!options.allowCodeFromDisk,
    sealed: options.sealed,
    readsDisk: !!options.allowCodeFromDisk || !!options.otherEntries?.length,
    reveal: (path, text) => revealer.reveal(path, text, !path.includes("/node_modules/")),
    async embed(path) {
      const { outputs } = await Bun.build({
        entrypoints: [entry],
        files: { [entry]: `import path from ${JSON.stringify(path)} with { type: "file" }; export { path };` },
        naming: { asset: options.assetNaming },
      });
      return (assets.push(outputs[1]), join(EMBEDDED, outputs[1].path));
    },
    manifests,
    async contents() {
      const contents = lessons.contents ?? (await contentsByAOT(lessons.entries)) ?? bundled;
      const pages = contents.values().flatMap(list => list.flatMap(i => (i.kind === "html_manifest" ? i.file : [])));
      const missing = new Set(pages).difference(manifests);
      if (!missing.size) return contents;
      const more = await bundlePages(missing, entry, EMBEDDED);
      for (const [path, manifest] of more.manifests) manifests.set(path, manifest);
      return (assets.push(...more.files), contents);
    },
    hasUnknownName: () => hasUnknownName(lessons.entries),
    resolved: (path, wanted, isRequired) =>
      bundled
        .get(path)
        ?.find(
          ({ name, file, kind }) =>
            name === wanted &&
            kind.startsWith("require") === isRequired &&
            name[0] !== "." &&
            bundled.has(file) &&
            existsSync(file),
        )?.file,
    isDropped(path, name) {
      if (!metafile || lessons.failing.size) return false;
      if (kept.has(path)) return !!name && !declared.has(stemOf(name));
      return (
        path.includes("/node_modules/") &&
        (bundled.has(path) || /"sideEffects":\s*false/.test(nearest("package.json", path)))
      );
    },
  });
  useNames(names);
  listModules([...revealer.listed], revealer.data, bundled.keys(), entry);
  const exchange = new Exchange(renamed);
  const usual = exchange.inTextOf(origins);
  // The program's own files have all of theirs.
  const zones = new DeadZones(usual.text, usual, /(^|\/)node_modules\//);
  if (usual.text.includes(" = __esm(")) for (const s of statementsOf(usual.text)) zones.add(s);
  return withLinks({
    source: exchange.in(applyEdits(usual.text, zones.edits(0))),
    workers: revealer.workers,
    data: revealer.data,
    listed: [...revealer.listed],
    addons: lessons.addons,
    assets,
    origins,
    inputs,
  });
}
/** The bundler puts the first value of a member of an enum where that is read, even if it is assigned. So a use that remains counts as a store. */
function assignsToEnum(source: string) {
  const inlined = new Set(Array.from(source.matchAll(/ \/\* (.*?) \*\//g), match => match[1]));
  if (!inlined.size) return false;
  const decode = (key: string) =>
    key.replace(/\\(?:x[\da-f]{2}|u[\da-f]{4}|u\{[\da-f]{1,5}\})/gi, code =>
      String.fromCodePoint(parseInt(code.replace(/^..\{?/, ""), 16)),
    );
  const members = new Set<string>();
  const initializers = /^( *)\(\((\S+)\) => \{\n(?= +\2\[)(?:\1 .*\n)+\1\}\)\((\S+) \|\|= \{\}\);/gm;
  const rest = source.replace(initializers, (all, _indent, _parameter, name) => {
    for (const [, key] of all.matchAll(/\["(.*?)"\] = /g))
      if (inlined.has(decode(key))) members.add(`${name}.${decode(key)}`);
    return "";
  });
  if (!members.size) return false;
  if (storesThroughAlias(rest, members)) return true;
  return rest
    .matchAll(/(?<![\w$])((?:\\u\{\w+\}|[\w$])+)(?:\.((?:\\u\{\w+\}|[\w$])+)|\[["`](.*?)["`]\])/g)
    .some(([, name, key, quoted]) => members.has(`${name}.${decode(key ?? quoted)}`));
}
async function withCyclesInOrder(made: Bundle, entry: string, options: FlattenOptions, lessons: Lessons) {
  for (let paths = new Set<string>(); ;) {
    const ways = Order.waysIn(withUsualNames(made.source), made.metafile!, entry);
    if (ways.isSubsetOf(paths)) return made;
    lessons.kept = { paths: (paths = paths.union(ways)), contents: contentsOf(made.metafile!) };
    // It has files that the bundler did not look at before.
    made = await bundle(entry, options.assetNaming, lessons).catch(() => made);
  }
}
const modulesIn = (made: ReturnType<typeof load>) => made.inputs ?? Array.from(filesIn(made), name => resolve(name));
/** AOT also follows NODE_ENV through imports, variables and control flow. This names the files that it leaves out that way. */
async function withWarningsOfMode(made: ReturnType<typeof load>, { entries, contents }: Lessons, bundled?: Bundle) {
  const modules = modulesIn(made);
  const own = [...new Set([...modules, ...made.workers, ...(made.data?.keys() ?? [])])].filter(
    path => path[0] === "/" && !homeOf(path) && !entries.includes(path),
  );
  const readsMode = (path: string) =>
    (entries.includes(path) || /\.[cm]?[jt]sx?$/.test(path)) &&
    existsSync(path) &&
    READS_MODE.test(readFileSync(path, "utf8"));
  if (!own.length || ![...entries, ...modules].some(readsMode)) return made;
  const needed = contents ?? (await contentsByAOT(entries));
  const others = own.filter(path => needed?.has(path) === false);
  const possible = others.length ? await contentsByAOT(entries, UNDECIDED) : undefined;
  for (const path of others.filter(path => possible?.has(path)).sort())
    (made.warnings ??= []).push(
      `"${relative("", path)}" is in the executable although the branch that loads it never runs. If that is for development, have it test process.env.NODE_ENV itself`,
    );
  const shared = new Set(own).difference(new Set(others));
  for (const path of needed ? await dataForDevelopment(entries, shared, needed, !!made.inputs) : [])
    (made.warnings ??= []).push(
      `data of "${relative("", path)}" may be in the executable although the branch that reads it never runs. If that is for development, have it test process.env.NODE_ENV itself`,
    );
  const scripts = [...shared].filter(path => loaderFor(path) === "code").sort();
  if (!scripts.length) return made;
  const unreached = Map.groupBy(
    [...(bundled ? behindVariables(bundled) : []), ...(needed ? leftByBranches(scripts, made.origins, needed) : [])],
    ({ path }) => path,
  );
  for (const path of scripts.filter(path => unreached.has(path))) {
    const warning = `values of "${relative("", path)}" may be in the executable although the branch that reads them never runs. If that is for development, have it test process.env.NODE_ENV itself and load the file with require or import()`;
    (made.warnings ??= []).push(warning);
    (made.evidence ??= new Map()).set(
      warning,
      unreached.get(path)!.map(({ text }) => text),
    );
  }
  return made;
}
/** The build cannot tell which of these the program is going to read. */
function withWarningsOfMatches(made: ReturnType<typeof load>, { neighbors, dotfiles, assets, contents }: Lessons) {
  const isConfirmed = (path: string) => assets.some(asset => `${path}/`.startsWith(`${asset}/`));
  for (const path of dotfiles.size ? new Set(modulesIn(made).toSorted()) : [])
    if (dotfiles.has(path) && !contents?.has(path) && !isConfirmed(path))
      (made.warnings ??= []).push(
        `the dotfile "${relative("", path)}" is in the executable since a computed name matches it. Remove it, or confirm it with --asset`,
      );
  for (const path of [...neighbors].sort())
    if (made.data?.get(path) && !isConfirmed(path))
      (made.warnings ??= []).push(
        `"${relative("", path)}" is outside the project, but is in the executable since a computed path matches it. Spell out the paths that the program reads, or confirm this one with --asset`,
      );
  for (const [path, hasContents] of [...(made.data ?? [])].sort())
    if (hasContents && !homeOf(path) && !isConfirmed(path) && hasComments(path))
      (made.warnings ??= []).push(
        `the comments of "${relative("", path)}" may be in the executable, in case the program reads it as a file. Import it by a constant path, or confirm it with --asset`,
      );
  return made;
}
/** The linker takes a program that could tell a bundle from Bun's loader, or that the bundler refuses. */
async function combine(entry: string, options: FlattenOptions) {
  const { without = [], otherEntries = [] } = options;
  const lessons = new Lessons(
    [entry, ...otherEntries.filter(path => !path.endsWith(".node")).map(path => realpathSync(path))],
    options.assets?.map(path => realpathSync(path)) ?? [],
  );
  const bundling = bundle(entry, options.assetNaming, lessons);
  const made = await bundling.catch(error => void failOnMacro([error]));
  refuseToReplace(Object.keys(made?.metafile?.inputs ?? {}), options);
  const warningsIf = (isLinked: boolean) =>
    made && caveatsOfModules({ ...made, source: withUsualNames(made.source) }, lessons, isLinked);
  async function choose(made?: Bundle): Promise<ReturnType<typeof load>> {
    if (
      !without.includes("linker") &&
      (!made || without.includes("bundler") || showsLoader({ ...made, source: withUsualNames(made.source) }, lessons))
    )
      try {
        return { ...(await link(entry, options, lessons, made ?? {})), warnings: warningsIf(true) };
      } catch (error) {
        if (!(error instanceof NeedsBundler)) throw error;
      }
    const ordered = (made: Bundle) => withCyclesInOrder(made, entry, options, lessons);
    let loaded = load(await ordered(await bundling), entry, false, lessons, options);
    for (const path of loaded.unwrapped ?? []) lessons.wrapped.add(path);
    const again = loaded.unwrapped && (await bundle(entry, options.assetNaming, lessons).then(ordered, () => {}));
    // A module object is no reason for another file to be in the executable.
    if (again && filesIn(again).isSubsetOf(filesIn(loaded))) loaded = load(again, entry, false, lessons, options);
    return { ...loaded, warnings: warningsIf(false) };
  }
  const finish = (chosen: ReturnType<typeof load>) =>
    withWarningsOfMode(withWarningsOfMatches(chosen, lessons), lessons, made);
  if (made && (assignsToEnum(made.source) || lessons.takesNameOfWrapper)) return choose().then(finish);
  // The bundler lets a bad pattern through.
  return choose(made)
    .catch(error => (made && error instanceof SyntaxError ? choose() : Promise.reject(error)))
    .then(finish);
}

/** An unset NODE_ENV reads as "production". The environment stays as it is, so that no child inherits that. */
function withDefaultMode(source: string, origins: Origins) {
  if (!source.includes(MODE)) return source;
  // Positions come from comparing the two texts, which fails between edits that look alike.
  origins.text = origins.text.replaceAll(`process.env.${MODE}`, '(process.env.NODE_ENV ?? "production")');
  const [hasMode, edits] = [mentions(source, RegExp(MODE, "g")), [] as Edit[]];
  const before = "process.env" in GIVEN_DEFINES ? "" : ".env.";
  function visit(n: Node) {
    if (n.property?.name !== MODE || !source.endsWith(before + MODE, n.end))
      for (const c of children(n).filter(hasMode)) visit(Object.assign(c, { parent: n }));
    else if (!isTarget(n)) edits.push([n.start, n.end, `(${source.slice(n.start, n.end)} ?? "production")`]);
  }
  statementsOf(source, 0, source.lastIndexOf(MODE)).forEach(visit);
  return applyEdits(source, edits).replaceAll(before + MODE, before + "NODE_ENV");
}

/** `made` has what the closed attempt got from the bundler. */
export async function flatten(
  entry: string,
  open: boolean,
  options: FlattenOptions,
  made: { bundle?: ReturnType<typeof load> },
): Promise<Bundle> {
  entry = realpathSync(entry);
  const { source, links, ...files } =
    made.bundle ?? (await transpileAlone(entry, open)) ?? (made.bundle = await combine(entry, options));
  refuseToReplace([...files.origins.map.sources, ...files.workers], options);
  const [imports, parts]: string[][] = [[], []];
  const isCopy = (name: string, module: string) =>
    source.includes(`${name}.default`) ||
    (/^(node:)?(assert|events|module|stream)$/.test(module) &&
      RegExp(`typeof ${RegExp.escape(name)}(?![\\w$.[])`).test(source)) ||
    readsReplaced(source, name, module);
  let at = /^(#!.*)?/.exec(source)![0].length;
  for (const s of links) {
    if (s.source && !open && !isBuiltin(s.source.value)) throw new Error(`unsupported: the module ${s.source.value}`);
    if (s.type === "ImportDeclaration") imports.push(...variablesFor(s, open, isCopy));
    const kept = s.declaration ? source.slice(s.declaration.start, s.declaration.end) : "";
    parts.push(
      source.slice(at, s.start),
      s.type === "ExportDefaultDeclaration" && !s.declaration.id ? `(${kept});` : kept,
    );
    at = s.end;
  }
  const isCommonJS = hasComment(source, COMMON_JS_ENTRY);
  // The bundler drops an import that nothing uses. Bun only does that in TypeScript.
  const written = Object.entries(files.metafile?.inputs ?? {})
    .flatMap(([name, input]) => (/\.m?jsx?$/.test(name) ? input.imports : []))
    .flatMap(({ path, kind }) => (kind === "import-statement" ? `module("${path}")` : []));
  let mark = !isCommonJS && LOADS_STREAMS.test(imports.concat(written).join("")) ? `\n${IMPORTS_STREAMS}\n` : "";
  const named = written.concat(links.map(s => `module("${s.source?.value}")`));
  if (LOADS_OPERATORS.test(named.join(""))) mark += `\n${IMPORTS_OPERATORS}\n`;
  // These settings have their defaults in a program that does not spell them.
  if (open && options.allowCodeFromDisk)
    mark += `\n${READS_DISK}\n/* defaultMaxListeners captureRejections INSPECT_MAX_BYTES */\n`;
  else if (options.allowCodeFromDisk) mark += `\n${TAKES_PRELOADS}\n`;
  if (options.allowCodeFromDisk && !options.without?.includes("timeouts")) mark += `\n${LIMITS_FROM_DISK}\n`;
  const flat = imports.join("") + parts.join("") + source.slice(at) + mark;
  // The linker throws for those of a module that is loaded later.
  const missing = missingExports(source)
    .filter(({ name }) => !source.includes(`Export named '${name}' not found`))
    .map(
      ({ name, module }) =>
        `"${module}" has no export named "${name}". It may be undefined, and Bun throws a SyntaxError unless the program adds it`,
    );
  return {
    source: withDefaultMode(flat, files.origins),
    ...files,
    warnings: [...(files.warnings ?? []), ...new Set(missing)],
  };
}

/** The declarations that stand for an import. */
function variablesFor(s: Node, open: boolean, isCopy: (namespace: string, module: string) => boolean): string[] {
  const module = `__module(${JSON.stringify(s.source.value)})`;
  return s.specifiers.map(({ type, local: { name }, imported }: Node) => {
    // Only this one has a default that is not itself.
    const byDefault = s.source.value === "bun:sqlite" ? "Database" : undefined;
    const key = imported?.name ?? imported?.value ?? "default";
    const member = key === "default" ? byDefault : key;
    if (type === "ImportNamespaceSpecifier") {
      const mark = isBuiltin(s.source.value) ? "/*namespace*/" : "";
      return `const ${name}=${isCopy(name, s.source.value) ? `(m=>({...m,default:m${byDefault ? `.${byDefault}` : ""}}))(${module})` : module}${mark};`;
    }
    return open && member && isHostData(s.source.value, member)
      ? `let ${name};__later(()=>{${name}=${readOf(module, member)}});`
      : `const ${name}=${member === undefined ? module : readOf(module, member)};`;
  });
}

/** The imports and exports of a finished bundle, and the path of each file that it imports. */
function linksOf(path: string, source: string, cuts: number[]) {
  const links = cuts
    .filter(at => !at || source.startsWith("import", at) || source.startsWith("export", at))
    .flatMap(at => statementsOf(source, at).next().value ?? [])
    .filter(s => /^(Import|Export)/.test(s.type));
  const files = new Map<Node, string>();
  for (const s of links)
    if (s.attributes?.[0]?.value.value === "file") files.set(s, resolve(dirname(path), s.source.value));
    else if (s.source && !isProvided(s.source.value))
      throw new Error(`"${path}" imports ${s.source.raw}, so it is no finished bundle`);
  return { links, files };
}
/** The later stages know only the bundler's usual spelling of a module, and rely on its checks. */
function isAsBundled(source: string, cuts: number[]) {
  // A banner may be anything.
  const operator = Object.assign(/=[=>]*(\s?)/g, { lastIndex: cuts[cuts.length >> 1] });
  const spaces = Array.from(matchesInCode(source, cuts, operator).take(8), match => match[1]);
  return MARKED.test(source) && (!spaces.length || spaces.some(Boolean));
}
/** For --no-bundle. Only the imports are parsed, and nothing moves but by what is put in front. */
export async function adopt(entry: string, options: FlattenOptions, known?: number[]): Promise<Bundle> {
  entry = realpathSync(entry);
  const source = readFileSync(entry, "utf8");
  const cuts = known ?? cutsOf(source);
  if (!isAsBundled(source, cuts))
    throw new Error("--no-bundle needs the output of bun build --target=bun --format=esm, without --minify-whitespace");
  const { links, files } = linksOf(entry, source, cuts);
  for (const [text] of matchesInCode(source, cuts, /(?:import|require)\(["']\..*?\.[cm]?js["']\)/g))
    throw new Error(`"${entry}" has ${text}, so it is no finished bundle`);
  const paths = [...new Set(files.values())];
  refuseToReplace(paths, options);
  const stub = paths.map((path, n) => `import f${n} from ${JSON.stringify(path)} with { type: "file" };`).join("");
  const { outputs } = await Bun.build({
    entrypoints: [entry],
    files: { [entry]: `${stub}export default [${paths.map((_, n) => `f${n}`)}];` },
    publicPath: EMBEDDED,
    naming: { asset: options.assetNaming },
  });
  const embedded = (await import(URL.createObjectURL(new Blob([outputs[0]])))).default;

  const [imports, pieces, blanked] = [[] as string[], [] as string[], new Set<number>()];
  let at = 0;
  function blank(from: number, to: number) {
    pieces.push(source.slice(at, from), source.slice(from, (at = to)).replace(/./g, " "));
    blanked.add(from);
  }
  blank(0, /^(#!.*)?/.exec(source)![0].length);
  for (const s of links) {
    if (s.type === "ExportDefaultDeclaration" || exportsOf(s).some(([name]) => /^(default|then)$/.test(name)))
      throw new Error("--no-bundle does not take an entry that exports default or then");
    if (files.has(s))
      for (const { local } of s.specifiers)
        imports.push(`const ${local.name}=${JSON.stringify(embedded[paths.indexOf(files.get(s)!)])};`);
    else if (s.type === "ImportDeclaration") imports.push(...variablesFor(s, true, () => false));
    blank(s.start, s.declaration?.start ?? s.end);
  }
  const head = withNamespaces(imports.join(""), source) + (LOADS_STREAMS.test(imports.join("")) ? IMPORTS_STREAMS : "");
  useNames(new Map());
  return {
    source: [head, ...pieces, source.slice(at)].join(""),
    cuts: cutsOf(head).concat(cuts.filter(at => !blanked.has(at)).map(at => at + head.length)),
    workers: [],
    assets: outputs.slice(1),
    origins: new OwnOrigins(source, entry),
  };
}

/** Whether a member that is read from a namespace is replaced in its module, which the namespace does not follow. */
function readsReplaced(source: string, namespace: string, module: string) {
  if (source.length > 4e6) return false;
  const id = `"(?:node:)?${RegExp.escape(module.replace("node:", ""))}"`;
  return source
    .matchAll(RegExp(`import ([\\w$]+)[^;"]* from ${id}| ([\\w$]+) = \\w*require\\(${id}`, "g"))
    .flatMap(([, a, b]) => source.matchAll(RegExp(`${RegExp.escape(a ?? b)}(\\.\\w+) = `, "g")))
    .some(([, member]) => source.includes(namespace + member));
}
const CALLS_SYNC =
  /\bsyncBuiltinESMExports\d*(\)?(\?\.)?\(| as |: [\w$]+[^{}]*\} = )|\.syncBuiltinESMExports\b|\["syncBuiltinESMExports"\]/;
export const syncsExports = (source: string) => source.includes("syncBuiltinESMExports") && CALLS_SYNC.test(source);
/** What `variablesFor` gives, with the name and the value of a named import. */
const DECLARED_IMPORT =
  /(?:const |let [\w$]+;__later\(\(\)=>\{)([\w$]+)=(__module\("[^"]+"\)\.(?!__namespace)[\w$]+)(?:\}\))?;|const [^ =]+=__module\([^;]*;/gy;
/**
 * With the system library, `import * as` of a built-in module gives a real namespace.
 * In a program that calls `syncBuiltinESMExports`, named imports become variables that it sets again.
 */
export function withNamespaces(source: string, program = source) {
  source = source.replace(/^(const|let) .*\/\*namespace\*\/;/, imports => {
    const isCode = testForCode(imports);
    return imports.replace(/=[^;_]*(__module\("[^"]+"\))\)?\/\*namespace\*\//g, (all, module, at) =>
      isCode(at + all.lastIndexOf(")")) ? `=${module}.__namespace` : all,
    );
  });
  if (!syncsExports(program)) return source;
  return source.replace(DECLARED_IMPORT, (all, name, value) =>
    name ? `let ${name};__later.andOnSync(()=>{${name}=${value}});` : all,
  );
}

/** Imports come first, so reading one of these during the build would leave the whole program to run time. */
function isHostData(module: string, member: string) {
  if (!isBuiltin(module) || /^(bun|(node:)?process)$/.test(module)) return true;
  if (/^(node:)?(path\.(sep|delimiter|posix)|os\.EOL|util\.\w+)$/.test(`${module}.${member}`)) return false;
  return typeof Object.getOwnPropertyDescriptor(require(module), member)?.value !== "function";
}
