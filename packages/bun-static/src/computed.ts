// A file that computes what it loads gets a table of the files that it may mean. AOT has the last word on which those are.

import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize, relative, resolve } from "node:path";
import type { Bundle } from "./bundle";
import { GIVEN_DEFINES, GIVEN_LOADERS } from "./bunfig";
import { exportsOf, homeOf, isInModulePackage, metaOf, packageOf, virtualPath } from "./loader";
import { reach, resolveName } from "./modules/graph";
import { mentions, statementsOf } from "./parse";
import { boundNames, children, type Node } from "./scope";
import { applyEdits, prune, resolveAlone, type Edit } from "./sloppy";

export const COMPUTES =
  /\b__(dir|file)name\b|\b(require|import)\((?!\s*["'][^"']*["']\s*[,)]|\))|\brequire\.(resolve|call)\b|require(?<=(?:[(,=:>]|return) ?require)\s*[,;)}]|\beval\(["']require["']\)|\bmeta\.(url|dir|resolve\()|\bmodule(\.|\[["'])(id|filename|path)\b|\bnew [\w.]*Worker\(|\(module,(?<=[rR]equire\w*\)?\(module,)|\(module, ?["']|import\((?<=\(\s*["'`](?:return )?import\()["']/;
/** Unlike a relative path, one that starts so does not depend on the working directory. */
const BESIDE = "./.";
/** A string that leaves the rest of the name of a dotfile to be computed. */
const ENDS_IN_DOT = /\/(["'`]\s*\+\s*["'`])?\.(["'`]|\$\{)/;
const HIDDEN_IMPORT = /^(new )?Function\(\s*.(\w+).,\s*.return import\(\2\);?.,?\s*\)$/;
const CODE = /(?<!\.d)\.([cm]?[jt]sx?|json)$/;
const DATA = /\.(json[5c]?|toml|ya?ml|txt)$/;
export const READS = /readFile|readdir|createReadStream|\bBun\.file\(|(exists|stat)Sync/;
const LISTS = /readdir|(exists|stat)Sync/;
/** The endings that a file tests for. */
const PICKS = /(?<=(?:endsWith\(|[=!]= ?)["'\x60][\w.]*\.)\w+(?=["'\x60])|(?<=\\\.)(?:\w+\??|\([\w|]+\))(?=\$\/)/g;
/** A directory that one of the program's own files lists. */
export interface Listing {
  directory: string;
  /** Whether it may have a use for that name. */
  wants(name: string): boolean;
}
const READER = /^(file|createReadStream|(readFile|readJ[sS][oO][nN]|copyFile|copy|cp)(Sync)?)$/;
const LISTER = /^(readdir|exists|l?stat|access)(Sync)?$/;
const WRITER =
  /\b(createWriteStream|Bun\.write|((write|append|output)(File|J[sS][oO][nN])|mkdirp?|mkdtemp|ensureDir|rm|rmdir|unlink|rename)(Sync)?)\b/;
const ON_PATHS =
  /^(join|resolve|relative|normalize|dirname|basename|extname|startsWith|indexOf|replace|require|pathToFileURL|log|error|warn)$/;
/** What `bun compile` never takes from a package. */
const PRIVATE = /(^|\/)(\.|node_modules\/)|(\.lockb?|-lock\.\w+|shrinkwrap\.json)$/;
/** The text of such a file has comments, which its module does not. */
const COMMENTED = /\.([cm]?[jt]sx?|json[5c]|toml|ya?ml)$/;
const ITSELF = /^(__filename|import\.meta\.(url|path|filename))$/;
const HERE = /^(__dirname|import\.meta\.dir\w*|[\w.]*dirname\(.*(__filename|import\.meta\.\w+)\)+)$/;

const keyFunction = (directory: string) => `function __keyOf(name) {
  let path = typeof name === "string" ? name : name?.href;
  if (typeof path !== "string") return;
  if (path.startsWith("file://")) path = decodeURI(path.slice(7));
  if (path[0] === ".") path = ${JSON.stringify(directory)} + "/" + path;
  if (path[0] !== "/") return path;
  const parts = [];
  for (const part of path.split("/")) part === ".." ? parts.pop() : part && part !== "." && parts.push(part);
  return "/" + parts.join("/") + (path.endsWith("/") || path.endsWith("/.") || path.endsWith("/..") ? "/" : "");
}`;

/** `__dirname` is where a file was during the build. As in AOT, what is not there any more is looked for in the executable. */
const fallbackFunction = (
  roots: string[][],
  home: string | false,
  process: string,
) => `function __orEmbedded(path, isRead) {
  if (typeof path !== "string") return path;
  const { existsSync, statSync } = ${process}.getBuiltinModule("fs");
  if (existsSync(path)${home ? ` || existsSync(${JSON.stringify(home)})` : ""}) return path;
  const whole = ${process}.getBuiltinModule("path").normalize(path);
  for (const [real, virtual] of ${JSON.stringify(roots)}) {
    const other = virtual + whole.slice(real.length);
    if ((whole + "/").startsWith(real + "/") && existsSync(other) && !(isRead && ${COMMENTED}.test(other) && !statSync(other).size)) return other;
  }
  return path;
}`;
function nameOfCall({ callee }: Node): string {
  callee = callee?.expressions?.at(-1) ?? callee;
  return (callee?.property ?? callee)?.name ?? "";
}

/** The name in `eval('import("name")')` or `Function('return import("name")')`. */
function nameInText(n: Node, source: string) {
  const [callee, [first, second]] = [n.callee.expressions?.at(-1) ?? n.callee, n.arguments];
  if (!/^(eval|Function)$/.test(callee.name) || callee.v || !first || second) return;
  if (n.callee.expressions?.some((e: Node) => e !== callee && e.type !== "Literal")) return;
  const code = first.quasis?.length === 1 ? first.quasis[0].value.cooked : first.value;
  const found = /^(return )?import\((["'])([\w@#./-]+)\2\);?$/.exec(code);
  if (!found || /\b(class|function|const|let|var|import|as) (eval|Function)\b/.test(source)) return;
  if (found[1] ? callee.name === "Function" : callee.name === "eval" && n.type === "CallExpression") return found[3];
}

const pathsIn = (source: string) =>
  source.match(/(?<=(?<!from ?|import ?|(?:Sync|[fF]ile|Stream)\()["'`])\.\.?\/[\w./@-]+(?=["'`])/g) ?? [];

/** The scripts that it names from its own directory. */
const scriptsBeside = (source: string) =>
  Array.from(
    source.matchAll(/\b__dirname(?: ?\+ ?["']\/|\}\/|, ?["'])([\w./-]+\.[cm]?[jt]s)["'`]/g),
    ([, name]) => "./" + name,
  );

const isText = (n?: Node): boolean =>
  typeof n?.value === "string" || (n?.operator === "+" && isText(n.left) && isText(n.right));
/** Whether the bundler follows it. */
const isFolded = (n?: Node): boolean => (n?.test ? isFolded(n.consequent) && isFolded(n.alternate) : isText(n));

function membersOfAlias(n: Node, source: string) {
  while (/^(Conditional|Logical)/.test(n.parent.type)) n = n.parent;
  const holder = n.parent.id ?? n.parent.left;
  return ["cache", "extensions", "main", "resolve"].filter(key =>
    holder?.name
      ? RegExp(`(?<![\\w$.])${RegExp.escape(holder.name)}\\.${key}\\b`).test(source)
      : holder?.properties?.some((p: Node) => p.key?.name === key),
  );
}
const definesWorker = (source: string) =>
  /^(export )?(class Worker ?\{|function Worker\()/m.test(source) && !/worker_threads|\.Worker\b/.test(source);
/** A class in a file that loads others may have one of those start a thread. */
function importsOwnWorker(path: string, source: string) {
  const name = /\bimport ?\{(?:[^{}]*,)?\s*Worker\s*(?:,[^{}]*)?\} ?from ?["'](\.[^"']*)/.exec(source)?.[1];
  const file = name && resolveName(name, path);
  const text = file && existsSync(file) ? readFileSync(file, "utf8") : "";
  const loaded = text.matchAll(/\b(?:from ?["']|(?:require|import)\(["']?)([^"')]*)/g);
  return definesWorker(text) && loaded.every(([, other]) => isBuiltin(other));
}
/** Not if the program has a class of that name which is its own. */
export const startsThread = ({ type, callee }: Node, path: string, source: string) =>
  type === "NewExpression" &&
  (callee.property ?? callee).name === "Worker" &&
  !(callee.name && (definesWorker(source) || importsOwnWorker(path, source)));

/** The files that `bun compile` puts into the executable, and what each may load. */
export type Contents = Map<string, { name: string; file: string; kind: string; type?: string }[]> & {
  /** Those that are only there to be read. */
  data?: Set<string>;
  /** The modules to which no reported name leads from an entry. */
  unreached?: Set<string>;
  /** Those that are CommonJS. */
  scripts?: Set<string>;
  /** The modules whose names AOT has followed to a call, even if a statement imports them too. */
  followed?: Set<string>;
};
export const contentsOf = ({ inputs }: Bun.BuildMetafile): Contents =>
  new Map(
    Object.entries(inputs).map(([file, { imports }]) => [
      resolve(file),
      imports.map(i => ({ name: i.original ?? i.path, file: resolve(i.path), kind: i.kind, type: i.with?.type })),
    ]),
  );
async function buildWithAOT(
  entrypoints: string[],
  aotTesting: string[] = [],
  plugins: Bun.BunPlugin[] = [],
  define = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "bun-static-"));
  const withoutChecks = async ({ path, loader }: Bun.OnLoadArgs) => ({
    contents: (await Bun.file(path).text()).replace(/^(#!.*\n)?/, "$&// @ts-nocheck\n"),
    loader,
  });
  try {
    return await Bun.build({
      entrypoints,
      define: { ...GIVEN_DEFINES, ...define },
      loader: GIVEN_LOADERS,
      compile: { aot: true, aotTesting, outfile: join(directory, "program") },
      plugins: [
        ...plugins,
        { name: "types", setup: build => void build.onLoad({ filter: /(?<!\.d)\.[cm]?tsx?$/ }, withoutChecks) },
      ],
      metafile: true,
      throw: false,
    } as Bun.BuildConfig);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
/** Undefined if AOT cannot load the program. `texts` has JavaScript to take the place of some files. */
export async function contentsByAOT(
  entrypoints: string[],
  define = {},
  texts?: Map<string, string>,
): Promise<Contents | undefined> {
  // AOT adds them as entries, which the metafile does not show.
  const followed = new Set<string>();
  const note = ({ path, kind }: Bun.OnResolveArgs) =>
    void (kind === "entry-point-build" && !entrypoints.includes(path) && followed.add(path));
  function setup(build: Bun.PluginBuilder) {
    build.onResolve({ filter: /^\// }, note);
    const filter = texts && RegExp(`^(${Array.from(texts.keys(), RegExp.escape).join("|")})$`);
    if (filter) build.onLoad({ filter }, ({ path }) => ({ contents: texts.get(path)!, loader: "js" }));
  }
  const plugin = { name: "entries", setup };
  const { success, metafile } = await buildWithAOT(entrypoints, ["InputsOnly"], [plugin], define);
  if (!success) return;
  const data = new Set(Object.entries(metafile!.inputs).flatMap(([name, { format }]) => (format ? [] : resolve(name))));
  const contents = contentsOf(metafile!);
  // The only data with imports are HTML files, and those are for the browser.
  const next = (path: string) => contents.get(path)?.map(({ file }) => file) ?? [];
  const ofBrowser = reach([...data].flatMap(next), next);
  for (const path of data) contents.set(path, []);
  const ofProgram = reach([...entrypoints, ...contents.keys().filter(path => !ofBrowser.has(path))], next);
  for (const path of ofBrowser.difference(ofProgram)) (contents.delete(path), data.delete(path));
  const unreached = new Set(contents.keys()).difference(reach(entrypoints, next)).difference(data);
  const scripts = new Set(
    Object.entries(metafile!.inputs).flatMap(([name, { format }]) => (format === "cjs" ? resolve(name) : [])),
  );
  return Object.assign(contents, { data, unreached, scripts, followed });
}
/** Whether AOT cannot tell what some name is, so that it keeps all of each file. To know that, it has to compile the program. */
export async function hasUnknownName(entrypoints: string[]) {
  const { success, logs } = await buildWithAOT(entrypoints);
  return success && logs.some(({ message }) => message.startsWith("TS100064"));
}

/** The directory of its nearest manifest, or else its own, with a slash at the end. */
function projectOf(path: string) {
  for (let directory = dirname(path); directory !== "/"; directory = dirname(directory))
    if (existsSync(join(directory, "package.json"))) return join(directory, "/");
  return join(dirname(path), "/");
}

export interface Guesses {
  entry: string;
  /** The linker sees to `require` and `import()`. */
  isLinked: boolean;
  /** Whether the file may be added to the program. `fits` says that docs/compiler/compatibility.mdx promises it. */
  admits(file: string, fits: boolean): boolean;
  addWorker(file: string): string;
  /** What a name with no constant part may be. */
  named(isRequired?: boolean): string[];
  /** The packages that a name of that pattern may be, if it is the argument of a call. */
  drivers(wanted: string, isRequired: boolean): string[];
  /** Whether a file of a package is for the executable. `isLikely` is the answer without AOT. */
  admitsData(file: string, isLikely: boolean): boolean;
  /** Whether the program's own files have that word, in any case. */
  isSpelled(word: string): boolean;
  /** The files that AOT has found for the calls of this one. */
  found: string[];
  /** Whether it is data of a package that AOT has found for some call. */
  isFollowed(file: string): boolean;
  /** Those of `--asset`. */
  assets: string[];
  /** The addons that its package looks for when it runs. */
  addons: string[];
  /** Whether AOT has found that addon for a call of this file. */
  admitsAddon(file: string): boolean;
  /** Of a compiled file, only the name is needed. */
  embed(file: string, hasContents: boolean): void;
  listed: Set<Listing>;
  /** The manifests of other projects that a computed directory has matched. */
  neighbors: Set<string>;
  /** Those that a computed name has matched. */
  dotfiles: Set<string>;
}

export function revealComputed(path: string, source: string, guesses: Guesses) {
  const { entry, isLinked, admits, admitsData, addWorker, named, drivers, isSpelled, found, assets, addons } = guesses;
  if (!COMPUTES.test(source)) return source;
  const [real, virtual] = [dirname(path), dirname(virtualPath(path, entry))];
  const text = (n: Node) => source.slice(n.start, n.end);
  const constants = new Map<string, string>();
  /** With "*" for what is not known. */
  function pattern(n?: Node): string {
    if (!n) return "*";
    if (typeof n.value === "string") return n.value;
    if (HERE.test(text(n))) return BESIDE;
    if (ITSELF.test(text(n)) && packageOf(path)) return `${BESIDE}/${basename(path)}`;
    if (n.quasis)
      return n.quasis
        .map((q: Node, at: number) => q.value.cooked + (q.tail ? "" : pattern(n.expressions[at])))
        .join("");
    if (n.operator === "+" && n.left) return pattern(n.left) + pattern(n.right);
    if (/^(href|pathname)$/.test(n.property?.name)) return pattern(n.object);
    const [name, parts] = [(n.callee?.property ?? n.callee)?.name, n.arguments?.map(pattern)];
    if (name === "URL" && text(n).endsWith("import.meta.url)"))
      return `${BESIDE}/${parts[0].replace(/(?<=^|\/)\.\.?$/, "$&/")}`;
    if (name === "dirname" && parts[0] === `${BESIDE}/${basename(path)}`) return BESIDE;
    const file =
      name === "resolve" &&
      n.callee.object?.name === "require" &&
      /^\.[^*]*$/.test(parts[0]) &&
      fileOf(parts[0], "resolve");
    if (file && file !== fileOf(parts[0], "import")) return `./${relative(real, file)}`;
    // The separator of a list is no path.
    if (name === "join" && `${parts}` === ".") return "*";
    if (/^(join|resolve|fileURLToPath|pathToFileURL)$/.test(name) && parts[0]?.[0] === ".") return parts.join("/");
    return constants.get(n.name) ?? "*";
  }

  type Kind = "require" | "import" | "resolve" | "worker";
  /** The kinds of use that come with options, such as `{ type: "json" }`. */
  const typed = new Set<Kind>();
  const uses: { kind: Kind; wanted: string; edits: Edit[] }[] = [];
  const edits: Edit[] = [];
  /** What a parameter named `require` is called with, as in a UMD wrapper. */
  const passed: string[] = [];
  const driven = { require: new Set<string>(), import: new Set<string>() };
  /** The calls of `import.meta.resolve` that name a file of a package. */
  const located = new Map<Node, string>();
  /** The names of those whose results may be imported. */
  const imported = new Set<string>();
  /** The members of `require` that are read under another name. */
  const aliased = new Set<string>();
  /** The paths of a CommonJS file that the text of an `eval` asks for. They are only declared if code mentions them. */
  const evaluated = new Set<string>();
  let isModule = /\.m[jt]s$/.test(path) || (!/\.c[jt]s$/.test(path) && isInModulePackage(path));
  let isDeclared = false;
  let hiddenImports = "";
  /** A package hides such a pattern from bundlers, since few programs need its files. So one has to spell a file or their directory. */
  function followAlias({ parent }: Node) {
    const name = (parent.id ?? parent.left)?.name;
    const calls = name
      ? source.matchAll(
          RegExp(`(?<![\\w$.])${RegExp.escape(name)}\\(\\s*["'\`](\\.[\\w./-]+/)(["']\\s*\\+|\\$\\{)`, "g"),
        )
      : [];
    for (const [, directory] of calls) {
      const isWanted = isSpelled(basename(directory).toLowerCase().replace(/s$/, ""));
      for (const file of namesFor(directory + "*"))
        if (
          isWanted ||
          isSpelled(
            basename(file)
              .toLowerCase()
              .replace(/\.\w+$/, ""),
          )
        )
          if (!file.endsWith(".json")) passed.push(file);
    }
  }
  const home = homeOf(path);
  const hasMeta = /\bmeta\.(url|dir)/.test(source);
  const isOnDisk = /\b(__dirname|require\.resolve)\b/.test(source) && !/\b__dirname\s*=(?!=)/.test(source);
  const reads = hasMeta ? READS.test(source) : isOnDisk && (home ? READS : /readdir/).test(source);
  const embedded = [...assets, ...addons];
  const embed = (file: string, hasContents: boolean) => (embedded.push(file), guesses.embed(file, hasContents));
  /** The expressions that make a path from `__dirname`, by their ranges. */
  const paths = new Map<string, string>();
  const rangeOf = (n: Node) => `${n.start} ${n.end}`;
  /** As `bun compile` does, this embeds the data of packages. Of the program's own files it takes only the manifest. */
  function embedData(n: Node, wanted: string) {
    const isListed = /^readdir/.test((n.parent.callee?.property ?? n.parent.callee)?.name);
    if (/^(\.*\/)*\*?$/.test(wanted)) return;
    if (WRITER.test(nameOfCall(n.parent)) || normalize(wanted).startsWith(`${basename(path)}*`)) return;
    const isRead = READS.test(nameOfCall(n.parent));
    if (!hasMeta && (!home || (!isRead && wanted.includes("*")))) return;
    for (const name of namesFor(isListed ? `${wanted}/*` : wanted)) {
      const file = join(real, name);
      const isAllowed = home
        ? file.startsWith(home) && !PRIVATE.test(file.slice(home.length))
        : wanted.endsWith("/package.json");
      if (!isAllowed || !existsSync(file) || !statSync(file).isFile() || (home && realpathSync(file) !== file))
        continue;
      // Programs and libraries are of no use there.
      if (file === path || (!hasMeta && !isRead && /(\/[^./]*|\.([cm]?js|node|exe|so|sh))$/.test(file))) continue;
      const holder = n.parent.id?.name;
      const isLikely = holder
        ? RegExp(`(readFile(Sync)?|createReadStream)\\)?\\(${RegExp.escape(holder)}[,)]`).test(source)
        : READER.test(nameOfCall(n.parent));
      if (!hasMeta && !admitsData(file, name === wanted && isLikely)) continue;
      embed(file, true);
      if (name !== wanted && !homeOf(file) && ![path, entry].some(own => file.startsWith(projectOf(own))))
        guesses.neighbors.add(file);
      const there = virtualPath(file, entry);
      if (!hasMeta || name !== wanted || join(virtual, name) === there) continue;
      const isURL = /URL$/.test(n.callee ? text(n.callee) : "");
      edits.push([n.start, n.end, isURL ? `new URL(${JSON.stringify(`file://${there}`)})` : JSON.stringify(there)]);
    }
  }
  function visit(n: Node) {
    if (n.type.endsWith("Specifier")) return;
    const p = n.parent;
    const use = (kind: Kind, name: Node, ...edits: Edit[]) => {
      uses.push({ kind, wanted: pattern(name), edits });
      if (name && packageOf(path) && /^(?![./]).*\*/.test(pattern(name)) && /require|import/.test(kind)) {
        const shape = RegExp(`^${pattern(name).split("*").map(RegExp.escape).join(".*")}$`);
        for (const other of drivers(pattern(name), kind === "require"))
          if (shape.test(other)) driven[kind as "import"].add(other);
      }
    };
    if (n.callee?.object?.meta && n.callee.property.name === "resolve" && n.arguments.length === 1) {
      const name = n.arguments[0].value;
      const file = /^[^./]/.test(name ?? ".") && !isBuiltin(name) && resolveName(name, path);
      if (file && file[0] === "/") located.set(n, file);
      else if (name?.[0] === "." && !isLinked && path !== entry)
        edits.push([n.start, n.end, JSON.stringify(new URL(name, metaOf(virtualPath(path, entry)).url))]);
    }
    if (n.type === "ImportExpression" && n.options && n.source.type !== "Literal") typed.add("import");
    if (n.callee?.name === "require" && !n.callee.v && n.arguments[1]) typed.add("require");
    if (n.type === "VariableDeclarator" && n.id.name && pattern(n.init)[0] === ".")
      constants.set(n.id.name, pattern(n.init));
    if (
      n.type === "ImportExpression" &&
      n.source.type !== "Literal" &&
      (!n.options || /\btype: ?.json\b/.test(text(n.options)))
    )
      use("import", n.source, [n.start, n.start + "import".length, "__importOwn"]);
    const made =
      (reads || (isOnDisk && assets.length)) && /^(Call|New|Binary|TemplateLiteral)/.test(n.type) && pattern(n);
    if (made && (made.startsWith(BESIDE + "/") || (made[0] === "." && n.callee?.object?.name === "require"))) {
      const isLoaded = p.callee?.name === "require" || p.type === "ImportExpression";
      if (reads && (hasMeta || !isLoaded)) embedData(n, made);
      if (isOnDisk && !isLoaded && p.operator !== "+" && !p.tag) paths.set(rangeOf(n), made);
    }
    if (isOnDisk && n.name === "__dirname" && /^readdir/.test((p.callee?.property ?? p.callee)?.name))
      paths.set(rangeOf(n), `${BESIDE}/*`);
    if ((hasMeta || isOnDisk) && !home && /^(read|open)dir(Sync)?$/.test(nameOfCall(n)) && n.arguments[0]) {
      const wanted = pattern(n.arguments[0]);
      const directory = resolve(real, wanted);
      const ending = RegExp(
        source
          .match(PICKS)
          ?.map(text => `\\.${text}$`)
          .join("|") ?? "",
      );
      const isSkipped = (name: string) => RegExp(`[=!]= ?["']${RegExp.escape(name)}["']`).test(source);
      const wants = (name: string) =>
        !path.startsWith(join(directory, name)) &&
        !isSkipped(name) &&
        (ending.test(name) || (!name.includes(".") && /recursive|isDirectory/.test(source)));
      if (`${wanted}/`.startsWith(BESIDE + "/")) guesses.listed.add({ directory, wants });
    }
    // What gets a directory of the package may search it for an addon.
    if (addons.length && isOnDisk && p?.arguments?.[0] === n && /^\.\/\.(\/\.\.)*\/?$/.test(pattern(n)))
      if (!ON_PATHS.test(nameOfCall(p))) paths.set(rangeOf(n), pattern(n) + "/*");
    // AOT also makes this test true of the entry.
    if (/^[=!]==?$/.test(n.operator) && `${[n.left, n.right].map(text).sort()}` === "__filename,process.argv[1]")
      if (!/\b__filename\s*=(?!=)/.test(source))
        edits.push([n.start, n.end, ` ${(path === entry) === (n.operator[0] === "=")} `]);
    // This keeps `import()` from a compiler that would turn it into `require`.
    if (n.callee?.name === "Function" && HIDDEN_IMPORT.test(text(n))) {
      use("import", p.callee === n && p.arguments[0], [n.start, n.end, "__importOwn"]);
      if (isLinked) edits.push([n.start, n.end, "(name => import(name))"]);
      const calls = p.id?.name ? source.matchAll(RegExp(`\\b${RegExp.escape(p.id.name)}\\(["'](.+?)["']\\)`, "g")) : [];
      for (const [, name] of calls) passed.push(name);
    }
    const hidden = n.callee && nameInText(n, source);
    const target = hidden && !isBuiltin(hidden) && resolveName(hidden, path);
    if (target && CODE.test(target) && admits(target, false)) {
      const name = `__importAt${n.start}`;
      hiddenImports += `function ${name}() { return import("${hidden}"); }\n`;
      edits.push([n.start, n.end, ` ${name}${nameOfCall(n) === "eval" ? "()" : " "}${text(n).replace(/.+/g, "")}`]);
    }
    if (n.callee?.name === "eval" && n.arguments[0]?.value === "require")
      use("require", p.callee === n && p.arguments[0], [n.start, n.end, "__requireValue()"]);
    if (n.callee?.name === "eval" && /Literal$/.test(n.arguments[0]?.type))
      for (const [name] of text(n.arguments[0]).matchAll(/\b__(dir|file)name\b/g)) evaluated.add(name);
    const first = startsThread(n, path, source) && n.arguments[0];
    if (first && !/^(Literal|Spread)/.test(first.type))
      use("worker", first, [first.start, first.start, "__workerOwn("], [first.end, first.end, ")"]);
    // The bundler would fill these in with the base name.
    if (
      !isLinked &&
      n.isUse &&
      !n.v &&
      n.name === "module" &&
      /^(id|filename|path)$/.test(p.property?.name ?? p.property?.value)
    )
      edits.push([n.start, n.end, "Object(module)"]);
    // A package hides a name from bundlers with `mod.require(name)` in a helper.
    if (home && n.name === "module" && !n.v && p.arguments?.[0] === n && p.arguments.length === 2)
      if (/require/i.test(nameOfCall(p)) || (isText(p.arguments[1]) && source.includes(".require("))) {
        use("require", p.arguments[1]);
        edits.push([n.start, n.end, "__withRequire(module)"]);
      }
    if (n.isUse && n.name === "require" && !n.written) {
      const [isCalled, member] = [p.callee === n, p.object === n && p.property.name];
      const isConstant = isCalled && typeof p.arguments[0]?.value === "string";
      if (n.v) isConstant && passed.push(p.arguments[0].value);
      else if (isCalled) isFolded(p.arguments[0]) || use("require", p.arguments[0], [n.start, n.end, "__requireOwn"]);
      else if (member === "resolve" && p.parent.callee === p && p.parent.arguments.length === 1)
        use("resolve", p.parent.arguments[0], [p.start, p.end, "__resolveOwn"]);
      else if (member ? member === "call" : p.operator !== "typeof") {
        use("require", undefined, [n.start, n.end, `${p.shorthand ? "require: " : ""}__requireValue()`]);
        if (packageOf(path)) followAlias(n);
        for (const key of membersOfAlias(n, source)) key === "resolve" ? use(key, undefined) : aliased.add(key);
      }
    }
    for (const child of n.shorthand ? [n.value] : children(n)) visit(child);
  }
  const matters = mentions(source, /\b(require|module|import|__dirname|__filename)\b|Worker\(|readFile|readdir/g);
  for (const s of statementsOf(source)) {
    isModule ||= /^(Import|Export)/.test(s.type);
    isDeclared ||= (s.declarations ?? s.specifiers ?? [s]).some((d: Node) =>
      boundNames(d.id ?? d.local).some(id => id.name === "require"),
    );
    if (COMPUTES.test(text(s)) || /__dirname|import\.meta/.test(text(s)) || (reads && matters(s)))
      visit(resolveAlone(prune(s, matters)));
    else
      for (const { id, init } of constants.size ? (s.declarations ?? []) : [])
        if (id.name && pattern(init).startsWith(BESIDE + "/")) constants.set(id.name, pattern(init));
  }
  // As in AOT, what a computed name finds can also be listed, and read if it is data.
  if (reads && LISTS.test(source) && uses.some(({ kind }) => kind === "require" || kind === "import"))
    for (const file of found)
      if (packageOf(file) === packageOf(path) && existsSync(file) && statSync(file).isFile() && file !== entry)
        embed(file, !(hasMeta ? /\.[cm]?[jt]sx?$/ : COMMENTED).test(file));
  for (const [n, file] of located) {
    const url = JSON.stringify(metaOf(virtualPath(file, entry)).url);
    if (!isLinked && CODE.test(file) && uses.some(({ kind, wanted }) => kind === "import" && wanted === "*")) {
      imported.add(n.arguments[0].value);
      edits.push([n.start, n.end, url]);
    } else edits.push([n.start, n.start, " __orURL(() => "], [n.end, n.end, `, ${url})`]);
  }

  function namesFor(wanted: string, isDeep = false, isRequired = false): string[] {
    if (!wanted.includes("*")) return [wanted];
    if (wanted[0] !== ".") return [...passed, ...imported, ...pathsIn(source), ...named(isRequired)];
    const [, base, rest] = /^([^*]*\/)?(.*)/s.exec(normalize(wanted.replace(/\*+/g, "*")))!;
    const cwd = join(real, base ?? "");
    const globs = existsSync(cwd) && statSync(cwd).isDirectory() ? [rest, `${rest}.*`, `${rest}/index.*`] : [];
    if (isDeep && globs.length && rest[0] === "*" && /\w/.test(base ?? "") && !existsSync(join(cwd, "node_modules")))
      globs.push(`*/**/${rest}`);
    return globs
      .flatMap(glob => [...new Bun.Glob(glob).scanSync(cwd)].sort())
      .filter(name => rest.includes("node_modules") || !name.includes("/node_modules/"))
      .map(name => `./${base ?? ""}${name}`);
  }
  function fileOf(name: string, kind: Kind) {
    return isBuiltin(name) ? name : resolveName(name, path, kind === "require" || kind === "resolve");
  }
  const hasRealPaths =
    /\b__(dir|file)name\b|(?<!Promise)\.(resolve|filename)\b|\b(module|parent|main)\)?\.(id|path)\b/.test(source);
  const resolved = new Set(uses.map(use => use.kind === "resolve" && fileOf(use.wanted, use.kind)));
  /** The results of `require.resolve` that an import does not find under the same name. */
  const ofRequire = uses.flatMap(({ kind, wanted }) => {
    const file = kind === "resolve" && fileOf(wanted, kind);
    return file && file !== fileOf(wanted, "import") ? `./${relative(real, file)}` : [];
  });
  const resolvesNames = /\b__(dir|file)name\b|[rR]equire\w*\.resolve\b/.test(source);
  function keysOf(kind: Kind, name: string, file: string, wanted: string, isDriver: boolean) {
    if (imported.has(name)) return [name, virtualPath(file, entry)];
    if (isDriver && !resolvesNames) return [name];
    // Data that may have been found from the working directory, or that the program may write, is its input.
    const writes = /writeFile|\bBun\.write\(/.test(source) && !/\/node_modules\/|\/package\.json$/.test(file);
    const knowsRealPaths =
      hasRealPaths && (!DATA.test(file) || (!writes && (wanted.startsWith(BESIDE + "/") || resolved.has(file))));
    const stem = name.replace(/\/(index\.\w+)?$/, "");
    const names = [name, name.replace(/\.\w+$/, ""), stem, ...(join(real, stem) === file ? [] : [stem + "/"])].filter(
      other => other === name || fileOf(other, kind) === file,
    );
    const bases = knowsRealPaths ? [virtual, real] : [virtual];
    const keys =
      name[0] === "."
        ? bases.flatMap(base => names.map(other => join(base, other.replace(/(^|\/)\.\.?$/, "$&/"))))
        : [name];
    return [
      ...new Set([...keys, ...(knowsRealPaths ? [file] : []), ...(name[0] === "." ? [virtualPath(file, entry)] : [])]),
    ];
  }

  let added = "";
  for (const [kind, list] of Map.groupBy(uses, use => use.kind)) {
    if (isDeclared && kind[0] === "r") continue;
    const cases = new Set<string>();
    const type = typed.has(kind) && (kind === "import" ? "options?.with?.type" : "options?.type");
    const given = driven[kind as "import"] ?? new Set(kind === "resolve" ? driven.require : []);
    const others = kind === "worker" ? scriptsBeside(source) : [...given, ...(kind === "import" ? ofRequire : [])];
    for (const wanted of new Set(list.map(use => use.wanted)))
      for (const name of [
        ...namesFor(wanted, kind in driven, kind[0] === "r"),
        ...(/^(?!\.).*\*/.test(wanted) ? others : []),
      ]) {
        const file = fileOf(name, kind);
        if (!file || (kind === "worker" && !/^[./]/.test(name))) continue;
        // The dot of "." + name, and the one that stands for __dirname, are not that of a dotfile.
        const startsWithDirectory =
          wanted.startsWith(".*") || (wanted.startsWith(BESIDE + "*") && !ENDS_IN_DOT.test(source));
        const fits =
          wanted[0] === "."
            ? !startsWithDirectory && (!DATA.test(file) || wanted.endsWith(extname(file)))
            : passed.includes(name) || given.has(name) || (kind === "import" && imported.has(name));
        const isFound = found.includes(file) || guesses.isFollowed(file);
        const isData = DATA.test(file) && kind !== "worker" && (fits || (!type && isFound));
        // This has AOT asked, so that the next attempt knows.
        if (!CODE.test(file) && DATA.test(file) && !isData) named();
        const isLoadable =
          CODE.test(file) || isData || (kind === "require" && file.endsWith(".node") && guesses.admitsAddon(file));
        if (kind !== "resolve" && !isBuiltin(file) && !(isLoadable && admits(file, fits))) continue;
        if (reads && kind !== "resolve" && wanted[0] === "." && wanted.includes("*"))
          embed(file, DATA.test(file) && (hasMeta || !COMMENTED.test(file)));
        if (kind !== "resolve" && /^\..*\*/.test(wanted) && basename(name)[0] === ".") guesses.dotfiles.add(file);
        const value = JSON.stringify(kind === "worker" ? addWorker(file) : kind === "resolve" ? file : name);
        const labels = keysOf(kind, name, file, wanted, given.has(name)).map(key => `case ${JSON.stringify(key)}:`);
        // What is asked for as data never runs.
        if (type && !isBuiltin(file) && !file.endsWith(".json"))
          labels.push(`if (![undefined, "js", "jsx", "ts", "tsx"].includes(${type})) break;`);
        cases.add(`${labels.join(" ")} return ${kind === "require" || kind === "import" ? kind : ""}(${value});`);
      }
    if (!cases.size || (isLinked && kind !== "worker")) continue;
    const otherwise = kind === "worker" ? "" : kind === "resolve" ? "require.resolve" : kind;
    const params = type ? "name, options" : "name";
    added += `function __${kind}Own(${params}) { switch (__keyOf(name)) { ${[...cases].join(" ")} } return ${otherwise}(${params}); }\n`;
    edits.push(...list.flatMap(use => use.edits));
  }
  if (edits.some(edit => edit[2].endsWith("__requireValue()"))) {
    const resolver = added.includes("function __resolveOwn") ? "__resolveOwn" : "require.resolve";
    const getters = [...aliased].map(
      key => `Object.defineProperty(__requireOwn, "${key}", { get: () => require.${key} });`,
    );
    added += `function __requireValue() { if (!__requireOwn.resolve) { __requireOwn.resolve = (name, options) => options ? require.resolve(name, options) : ${resolver}(name); ${getters.join("")} } return __requireOwn; }\n`;
  }
  if (added) added += keyFunction(virtual);
  added += hiddenImports;
  // This is how ncc asks whether a file is the entry. The cache lacks the file, and an error is better than a wrong answer.
  if (evaluated.size && source.includes("require.cache[eval(")) evaluated.delete("__filename");
  if (evaluated.size && !isModule && (/\.c[jt]s$/.test(path) || /\b(exports|require)\b/.test(source)))
    added += `function __evaluatedPaths() { return [${[...evaluated]}]; }\n`;
  if (edits.some(edit => edit[2] === "__withRequire(module)")) {
    const load = added.includes("function __requireOwn") ? "__requireOwn" : "require";
    added += `function __withRequire(mod) { mod.require = name => ${load}(name); return mod; }\n`;
  }
  if (edits.some(edit => edit[2].includes("__orURL")))
    added += "function __orURL(find, url) { try { return find(); } catch { return url; } }\n";

  function rootOf(wanted: string) {
    const start = resolve(real, wanted.replace(/[^/]*\*.*/s, "")) + "/";
    if (path.startsWith(start) && !wanted.includes("*")) return;
    if (embedded.some(file => `${file}/`.startsWith(start) || start.startsWith(`${file}/`))) return start.slice(0, -1);
  }
  /** The variables that may have a path to something embedded. One too many only costs a test. */
  const holders = new Set<string>();
  function isPath(n?: Node): boolean {
    if (!n) return false;
    if (paths.has(rangeOf(n)) && rootOf(paths.get(rangeOf(n))!)) return true;
    if (n.callee) return /^(join|resolve|normalize|dirname)$/.test(nameOfCall(n)) && isPath(n.arguments[0]);
    if (n.type === "ConditionalExpression") return isPath(n.consequent) || isPath(n.alternate);
    if (n.type === "LogicalExpression") return isPath(n.left) || isPath(n.right);
    return n.quasis
      ? isPath(n.expressions[0])
      : n.operator === "+"
        ? isPath(n.left)
        : n.type === "Identifier" && holders.has(n.name);
  }
  const exported = new Set<string>();
  function findHolders(n: Node) {
    if (/^(VariableDeclarator|Assignment)/.test(n.type) && isPath(n.init ?? n.right))
      holders.add((n.id ?? n.left).name);
    for (const [, local] of exportsOf(n)) exported.add(local);
    children(n).forEach(findHolders);
  }
  /** A path stays what it is until it is read or may leave the file, so that it can be compared and written to. */
  function fallBack(n: Node, p: Node, writes: boolean, outer?: Node) {
    const call = p.arguments?.includes(n) ? p : outer;
    const name = call ? nameOfCall(call) : "";
    const isAsked = call?.arguments[0] === n && (READER.test(name) || LISTER.test(name));
    const isKept =
      p.value === n ||
      p.elements ||
      (p.type === "AssignmentExpression" && p.right === n && p.left.object) ||
      (p.init === n && exported.has(p.id?.name));
    const leaves = call
      ? (call === p || isKept) &&
        !ON_PATHS.test(name) &&
        !READER.test(name) &&
        !WRITER.test(text(call.callee)) &&
        !name.endsWith("Worker")
      : !writes && (isKept || p.body === n || /^(Return|ExportDefault)/.test(p.type));
    if (isAsked ? !/^(Literal|Spread)/.test(n.type) : leaves && isPath(n))
      edits.push(
        [n.start, n.start, `${p.shorthand ? `${n.name}:` : ""} __orEmbedded((`],
        [n.end, n.end, isAsked && READER.test(name) ? "), true)" : "))"],
      );
    if (/^(Object|Array)Pattern$/.test(n.type)) return;
    const isLiteral = /^(ObjectExpression|ArrayExpression|Property)$/.test(n.type);
    for (const child of n.shorthand ? [n.value] : children(n)) fallBack(child, n, writes, isLiteral ? call : undefined);
  }
  const roots = [...new Set([...paths.values()].flatMap(wanted => rootOf(wanted) ?? []))];
  if (roots.length) {
    const writes = WRITER.test(source);
    const statements = [...statementsOf(source)];
    // A function may come before the variables that it reads.
    for (const s of [...statements, ...statements]) findHolders(s);
    for (const s of statements) fallBack(s, {}, writes);
    const pairs = roots.map(root => [root, dirname(virtualPath(`${root}/_`, entry))]);
    const process = /\b(function|const|let|var) process\b/.test(source) ? "globalThis.process" : "process";
    // Among its sources, a file that is missing has been removed.
    added += fallbackFunction(pairs, writes && path, process);
  }
  return applyEdits(source, edits) + (added && `\n;${added}`);
}

const isIn = (path: string, directory: string) => `${path}/`.startsWith(`${directory}/`);
/** As in AOT, a directory that can be listed also has the names of the modules that statements import. */
export function listModules(listed: Listing[], data: Map<string, boolean>, files: Iterable<string>, entry: string) {
  const present = listed.filter(({ directory }) => data.keys().some(file => isIn(dirname(file), directory)));
  for (const file of present.length ? files : [])
    if (file !== entry && /\.[cm]?[jt]sx?$/.test(file) && !packageOf(file) && existsSync(file))
      if (present.some(({ directory }) => isIn(file, directory))) data.getOrInsert(file, false);
}
/** Listing a directory of which nothing is embedded throws, but nothing would tell of one that is there in part. */
export function caveatsOfListings({ listed = [], data }: Pick<Bundle, "listed" | "data">, given: string[] = []) {
  return [...Map.groupBy(listed, ({ directory }) => directory)].flatMap(([directory, uses]) => {
    const files = [...data!.keys()].filter(file => isIn(dirname(file), directory));
    const assets = given.map(path => realpathSync(path));
    if (!files.length || assets.some(asset => isIn(directory, asset))) return [];
    const names = new Set([...files, ...assets].map(file => relative(directory, file).split("/")[0]));
    let all: string[] = [];
    // The build may only be allowed to open what it knows by name.
    try {
      all = readdirSync(directory);
    } catch {}
    const missing = all.sort().filter(name => name[0] !== "." && !names.has(name) && uses.some(use => use.wants(name)));
    if (!missing.length) return [];
    const more = missing.length > 1 ? ` and ${missing.length - 1} more` : "";
    return `a listing of "${relative("", directory)}" will lack "${missing[0]}"${more}. Add what the program needs with --asset`;
  });
}

/** Whether a file reads Bun's or Node's `isMainThread`, and not just something of its own by that name. */
export function asksForThread(source: string) {
  const near = Array.from(source.matchAll(/isMainThread(?=([^{};]*[^]{0,400}))/g), ({ 0: word, 1: after, index }) =>
    source.substring(index - 400, index + word.length + after.length),
  ).join(";");
  if (!near) return false;
  if (/(\bBun|(worker_threads|bun)["']\)+)\??\.isMainThread\b|\bisMainThread\b[^{};]*\}\s*=\s*Bun\b/.test(near))
    return true;
  return source.matchAll(/["'](?:(?:node:)?worker_threads|bun)["'](?=(\s*,\s*[^\s)])?)/g).some(({ 1: more, index }) => {
    const before = source.slice(Math.max(0, index - 400), index);
    // Nothing else that loads a module takes a second argument, while what runs the command "bun" does.
    if (more && !/\bimport\($/.test(before)) return false;
    const bound = /(([\w$]+\s*,\s*)?\{[^{}]*\}|[\w$]+)\s*(from\s*|=\s*(await )?([\w$]+\()+)$/.exec(before)?.[1] ?? "";
    const holder = /^[\w$]+/.exec(bound)?.[0].replaceAll("$", "\\$");
    return (
      /\bisMainThread\b/.test(bound) ||
      (!!holder &&
        RegExp(
          `(?<![\\w$.])${holder}(\\.default)?\\??\\.isMainThread\\b|\\bisMainThread\\b[^{};]*\\}\\s*=\\s*${holder}\\b`,
        ).test(near))
    );
  });
}
