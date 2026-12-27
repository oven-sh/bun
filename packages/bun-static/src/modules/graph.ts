// The files of a program, and which of them can simply stand in a row.

import { existsSync, statSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import type { Contents } from "../computed";
import { nearest, virtualPath } from "../loader";
import { awaitsIn, isFunction, type Node, type Var } from "../scope";
import type { Undeclared } from "../sloppy";
import { unitsIn, unitsReached } from "./awaits";
import {
  compilerOptionsFor,
  constantOf,
  File,
  isBlankData,
  isTarget,
  loaderFor,
  NeedsBundler,
  PARSERS,
  typeIn,
  type Request,
} from "./file";
import { filesBefore, patchesCopy, patchesIn } from "./patches";
import { bareNamesOf } from "./subpaths";

export interface Host {
  entry: string;
  /** What `Bun.main` is at run time. */
  script: string;
  readsDisk: boolean;
  /** `--allow-code-from-disk` */
  runsDisk: boolean;
  hasAssets: boolean;
  /** The files that may do no more than export what they require, with those names. */
  forwarding: Map<string, string[]>;
  /** Edits the paths of workers and data, and what a package computes. */
  reveal(path: string, text: string): string;
  /** Embeds a file, and gives its path at run time. */
  embed(path: string): Promise<string>;
  /** What the import of each HTML file gives. "contents" adds those of computed names. */
  manifests: Map<string, object>;
  /** What computed names may mean. */
  contents(): Promise<Contents>;
  /** Whether one may mean anything. This is slow. */
  hasUnknownName(): Promise<boolean>;
  /** Where the bundler has found a name that is no relative path. */
  resolved(path: string, name: string, isRequired: boolean): string | undefined;
  /** Whether the bundler had no need of the file, or of that declaration in it. */
  isDropped(path: string, name?: string): boolean;
  /** The scripts of static workers. To read one may reveal more. */
  workers?(): string[];
  /** What `new Worker` may call one, besides its path. */
  namesOfWorker?(path: string): string[];
}

/** The engine asks these for what the build has not found. */
export const PLUGIN =
  /\b(Bun|["']bun["']\))\.plugin\b|^(?=[^]*((from |\b(require|import)\()["']bun["']|= Bun;))[^]*\bplugin(\(| as |: \w+ \} =)|\bplugin\b[^{};]*\} from ["']bun["']|\bplugin\(\{|\bmock\.module\(/;
/** Of all files together, in bytes. */
const MAX_LINKED_SOURCE = 32_000_000;

export function reach<T>(from: Iterable<T>, next: (x: T) => Iterable<T>) {
  const found = new Set(from);
  for (const x of found) for (const other of next(x)) found.add(other);
  return found;
}
/** "fs" and "node:fs" are two files. */
export const hostName = ({ path }: File) => path.replace(/^node:/, "");
/** The keys that are assigned in the result of a call, or that follow it among arguments, as in `wrap(fs, "open", f)`. */
function keysStoredIn(call: Node): string[] {
  const refs: Var["refs"] = (call.parent.init === call && call.parent.id.v?.refs) || [];
  return [call, ...refs.map(ref => ref.node)].flatMap(n => {
    const { parent: p } = n;
    if (p.object === n && p.property && isTarget(p))
      return (p.computed ? constantOf(p.property) : p.property.name) ?? [];
    return (p.arguments?.[0] === n && p.arguments[2] && constantOf(p.arguments[1])) || [];
  });
}
export const withDependencies = (files: Iterable<File>) => reach(files, file => file.dependencies);
export function inOrder(files: Iterable<File>, seen = new Set<File>(), order: File[] = []) {
  for (const file of files)
    if (!seen.has(file)) (seen.add(file), inOrder(file.dependencies, seen, order), order.push(file));
  return order;
}

const formOf = (type?: string) => (!type ? "" : type === "json" ? type : "typed");
/** Also true of the packages that it replaces. */
export const isOfBun = (name: string) => isBuiltin(name) || !!process.getBuiltinModule(name);
const hasPackages = (path: string): boolean =>
  existsSync(join(path, "node_modules")) || (path !== "/" && hasPackages(dirname(path)));
export function resolveName(name: string, from: string, isRequired = false) {
  const isLocal = () => {
    const { paths = {}, baseUrl } = compilerOptionsFor(from);
    const own = /"name":\s*"(.+?)"/.exec(nearest("package.json", from))?.[1];
    return baseUrl || [own ?? [], Object.keys(paths!)].flat().some(key => name.startsWith(key.split("*")[0]));
  };
  try {
    // Without a directory of packages, Bun would download one.
    if (!/^[./#]|^file:/.test(name) && !hasPackages(from) && !isLocal()) return;
    return isRequired ? createRequire(from).resolve(name) : Bun.resolveSync(name, dirname(from));
  } catch {}
}

/** Whether its exports lead to a variable that gets its value behind an await. */
function exportsLate({ text, body, exports }: File) {
  const [units, functions] = [unitsIn(text, body), new Set(body.filter(isFunction).map(f => f.start))];
  const words = [...exports.values()].filter(local => typeof local === "string");
  const reached = unitsReached([{ names: [], words }], units);
  return units.slice(units.findIndex(unit => unit.awaits)).some(u => reached.has(u) && !functions.has(u.start));
}

export class Graph {
  #files = new Map<string, File>();
  #size = 0;
  #depthOfRequire = 0;
  #hasUnknownName = false;
  entry!: File;
  /** With any static worker, the entry is among them. */
  workers: File[] = [];
  undeclared: Undeclared = new Map();
  /** The requests that computed names may make. */
  guesses = new Map<File, Request[]>();
  /** Whether a computed name comes with options, such as `{ type: "json" }`. */
  asksForTypes = false;

  constructor(
    public host: Host,
    public hasPlugins = false,
  ) {}
  get files() {
    return [...this.#files.values().filter(file => file.format !== "host")];
  }
  /** Whether one of the program's own files has a match. */
  spells(pattern: RegExp) {
    return this.#files.values().some(file => file.isOwn && file.origins && pattern.test(file.text));
  }

  async #read(path: string, query = "", type?: string, form = "") {
    if (/\b(worker|sharedworker|url|inline)\b/.test(query)) throw new NeedsBundler();
    const loader = query === "?raw" ? "text" : loaderFor(path, type);
    const key = `${loader} ${form} ${path}${query}`;
    if (this.#files.has(key)) return this.#files.get(key)!;
    const file = new File(path, query, loader, form);
    this.#files.set(key, file);
    if (loader === "file") return Object.assign(file, { value: await this.host.embed(path) });
    const manifest = loader === "html" && this.host.manifests.get(path);
    if (manifest) return Object.assign(file, { value: manifest });
    if ((this.#size += statSync(path).size) > MAX_LINKED_SOURCE) throw new NeedsBundler();
    if (loader !== "code") {
      if (!Object.hasOwn(PARSERS, loader)) throw new NeedsBundler();
      try {
        const data = Bun.file(path);
        if (await isBlankData(data, loader)) return Object.assign(file, { value: {} });
        // XML says itself how it is encoded.
        return Object.assign(file, { value: PARSERS[loader](await (loader === "xml" ? data.bytes() : data.text())) });
      } catch (error: any) {
        return file.breakWith(`new SyntaxError(${JSON.stringify(error.message)})`);
      }
    }
    await file.readCode(text => this.host.reveal(path, text), this.undeclared);
    for (const request of file.requests) request.target = await this.#follow(file, request);
    return file;
  }
  async #follow(from: File, { name, kind, type }: Omit<Request, "target">) {
    const ofHost = () => this.#files.getOrInsertComputed(name, () => Object.assign(new File(name), { format: "host" }));
    if (isBuiltin(name)) return ofHost();
    if (name.startsWith("data:")) throw new NeedsBundler();
    const [, bare, query] = /^([^?]*)(.*)/s.exec(name)!;
    const isRequired = kind === "require" || kind === "resolve";
    const path = this.host.resolved(from.path, name, isRequired) ?? resolveName(bare, from.path, isRequired);
    if (path?.[0] === "/") {
      if (kind === "resolve") return new File(path);
      this.#depthOfRequire += +isRequired;
      // CommonJS runs once, whatever its type.
      const code = loaderFor(path, type) === "code" ? await this.#read(path, query, type) : undefined;
      const file = code?.format === "cjs" ? code : await this.#read(path, query, type, isRequired ? "" : formOf(type));
      const isSync = this.#depthOfRequire > 0 && kind !== "import";
      this.#depthOfRequire -= +isRequired;
      // An asynchronous load goes by the package, and not by the extension.
      const differs = file.isUnmarked && !isSync && path !== this.host.entry && nearest("package.json", path);
      return differs ? this.#read(path, query, type, "import") : file;
    }
    if (
      path ||
      isOfBun(name) ||
      (kind !== "statement" &&
        (this.host.readsDisk || (from.isOwn ? this.hasPlugins : PLUGIN.test(from.text)) || /^\/|^[\w-]+:/.test(name)))
    )
      return ofHost();
    const error = `__notFound(${[name, virtualPath(from.path, this.host.entry), !isRequired].map(x => JSON.stringify(x))})`;
    return this.#files.getOrInsertComputed(error, () => new File(name).breakWith(error));
  }

  async read() {
    this.entry = await this.#read(this.host.entry, "", "js");
    if (this.entry.isBroken) throw new NeedsBundler();
    for (let path; (path = this.host.workers?.().find(path => !this.workers.some(file => file.path === path)));) {
      const file = path === this.host.entry ? this.entry : await this.#read(path, "", "js");
      if (inOrder([file]).some(other => other.isBroken)) throw new NeedsBundler();
      this.workers.push(file);
    }
  }
  /** What AOT has found for `require.resolve`. */
  resolved: { from: File; name: string; path: string }[] = [];
  /** Adds what only computed names lead to. */
  async readGuesses() {
    const contents = await this.host.contents();
    for (const file of this.#files.values())
      for (const { name, kind, type, file: path } of (file.isOwn && file.origins && contents.get(file.path)) || []) {
        if (kind === "require-resolve" && contents.has(path)) this.resolved.push({ from: file, name, path });
        // AOT gives no type for a file that the parser of that type refuses.
        const types = new Set(file.computedImports.map(n => typeIn(n.options, "with", "type")));
        const isComputed = kind === "dynamic-import" && !file.requests.some(other => other.name === name);
        const only = (isComputed && types.size === 1 && [...types][0]) || undefined;
        const request = { name, kind: kind === "require-call" ? "require" : "import", type: type ?? only } as const;
        if (kind === "require-call" || kind === "dynamic-import" || kind === "html_manifest")
          this.guesses.getOrInsert(file, []).push({ ...request, target: await this.#follow(file, request) });
      }
    const named = new Set(contents.values().flatMap(list => list.map(({ file }) => file)));
    for (const path of contents.keys())
      if (!named.has(path) && existsSync(path) && !this.files.some(file => file.path === path))
        this.guesses.getOrInsert(this.entry, []).push({ name: path, kind: "require", target: await this.#read(path) });
    for (const file of this.files.filter(file => file.isOwn && file.origins))
      for (const kind of ["import", "require"] as const)
        if ((kind === "import" ? file.computedImports : file.loaders).length)
          for (const name of bareNamesOf(file.path, contents, kind === "require"))
            if (!this.guesses.get(file)?.some(other => other.name === name && other.kind === kind))
              this.guesses.getOrInsert(file, []).push({ name, kind, target: await this.#follow(file, { name, kind }) });
    const isRead = new Set(this.files.map(file => file.path));
    for (const path of contents.keys())
      if (!isRead.has(path) && existsSync(path) && !path.includes("/node_modules/")) await this.#read(path);
    this.asksForTypes = this.files.some(
      file => file.computedImports.some(n => n.options) || file.loaders.some(n => n.parent.arguments?.[1]),
    );
    const known = this.asksForTypes ? [...Object.keys(PARSERS), "file"] : [];
    const types = known.filter(type => this.spells(RegExp(`"${type}"`)));
    const asked = [
      ...this.guesses.values(),
      ...this.files.map(file => file.requests.filter(r => r.kind !== "statement" && !r.node)),
    ];
    for (const { path, query, loader, isOwn, isUnmarked, isBroken } of new Set(
      asked.flat().map(request => request.target),
    )) {
      if (isUnmarked && nearest("package.json", path)) await this.#read(path, query, undefined, "import");
      // A file that is not of the type that was asked for may only happen to fit the pattern.
      for (const type of isOwn && loader && loaderFor(path) !== "code"
        ? isBroken
          ? types
          : [undefined, ...types]
        : [])
        for (const form of ["", formOf(type)]) await this.#read(path, query, type, form);
    }
  }
  /** The program's own files get the loader's version of node:module. */
  replaceHostModule() {
    const file = Object.assign(new File("node:module"), { text: "__Module", value: require("node:module") });
    this.#files.set(file.text, file);
    for (const request of this.files.flatMap(file => (file.isOwn ? file.requests : [])))
      if (/^(node:)?module$/.test(request.name) && request.kind !== "resolve") request.target = file;
  }
  /** Whether CommonJS files queue jobs that run before the first ES module does. */
  get startsWithJobs() {
    const first = inOrder([this.entry]).filter(file => file.format === "cjs" && file !== this.entry);
    return reach(first, file => this.targetsOf(file, "require"))
      .values()
      .some(file => file.isOwn && file.startsJobs);
  }

  targetsOf(file: File, ...kinds: Request["kind"][]) {
    const requests = [...file.requests, ...(this.guesses.get(file) ?? [])];
    return requests.flatMap(({ kind, target }) => (kinds.includes(kind) && target.format !== "host" ? target : []));
  }
  /** By built-in module, the members that the program may replace before its first import copies them. */
  findReplaced() {
    const replaced = new Map<string, Set<string>>();
    if (this.spells(/syncBuiltinESMExports/)) return replaced;
    const [{ files }, eager] = [this, withDependencies([this.entry])];
    // These run when a later load has its built-in modules already.
    const late = reach(
      files.flatMap(file => (eager.has(file) ? [] : file.dependencies.filter(other => other.format === "cjs"))),
      file => this.targetsOf(file, "require"),
    );
    for (const file of files.filter(file => file.isOwn && !late.has(file)))
      for (const { kind, target, node } of file.requests)
        if (kind === "require" && node && target.format === "host" && isBuiltin(`node:${hostName(target)}`))
          for (const key of keysStoredIn(node))
            if (key !== "default") replaced.getOrInsert(hostName(target), new Set()).add(key);
    const required = files.flatMap(file =>
      file.requests.filter(r => r.kind === "require" && r.target.format === "host"),
    );
    const modules = new Set(required.map(({ target }) => hostName(target)));
    const known = new Map<string, Set<File>>();
    const before = (module: string) =>
      filesBefore(
        files.filter(file => file.requests.some(r => r.kind === "statement" && hostName(r.target) === module)),
        this.entry,
        (file, kinds) => this.targetsOf(file, ...(["statement", "require", "import"] as const).slice(0, kinds)),
      );
    for (const file of files.filter(file => file.origins))
      for (const [module, key] of patchesIn(file.text, modules))
        if (known.getOrInsertComputed(module, before).has(file)) replaced.getOrInsert(module, new Set()).add(key);
    for (const file of replaced.size ? files : [])
      for (const { kind, target } of file.requests)
        if (kind === "statement" && eager.has(file)) replaced.delete(hostName(target));
    return replaced;
  }
  /** By built-in module that has an import(), the members that the program may replace at any time. */
  findPatched(replaced: Map<string, Set<string>>) {
    const files = this.spells(/syncBuiltinESMExports/) ? [] : this.files.filter(file => file.origins);
    const modules = new Set(
      files.flatMap(file =>
        file.requests.flatMap(r => (r.kind === "import" && r.target.format === "host" ? hostName(r.target) : [])),
      ),
    );
    const patched = new Map(
      replaced.entries().flatMap(([name, keys]) => (modules.has(name) ? [[name, new Set(keys)]] : [])),
    );
    for (const { text } of files.filter(file => !patchesCopy(file.path)))
      for (const [module, key] of patchesIn(text, modules, true)) patched.getOrInsert(module, new Set()).add(key);
    return patched;
  }
  /** The data of which statements only take members. The rest is not for the executable, so no computed name finds it. */
  findPartial() {
    const files = this.#hasUnknownName ? [] : this.files;
    const stated = files.flatMap(file => this.targetsOf(file, "statement"));
    const whole = files.flatMap(file => [
      ...this.targetsOf(file, "require", "import"),
      ...file.imports.values().flatMap(({ name, request }) => (name === "default" ? [request.target] : [])),
    ]);
    const paths = new Set(whole.map(file => file.path));
    return new Set(stated.filter(file => file.format === "data" && !paths.has(file.path)));
  }
  /** For a program with computed names, once it has all of its files. */
  async askForUnknownName() {
    const matters = this.findPartial().size > 0;
    this.#hasUnknownName = matters && (await this.host.hasUnknownName());
  }
  #cyclic = new Map<File, boolean>();
  /** Whether it may be asked for while it is being loaded. */
  isCyclic(file: File) {
    const next = (file: File) => this.targetsOf(file, "statement", "require");
    return this.#cyclic.getOrInsertComputed(file, () => reach(next(file), next).has(file));
  }

  /** Whether it matters that a CommonJS file may be imported while it runs. In a package, only its top level counts. */
  mayBeReentered(file: File) {
    if (file.format !== "cjs" || file.isOwn) return file.format === "cjs" && this.isCyclic(file);
    const isOutside = (n?: Node): boolean => !n || (!isFunction(n) && isOutside(n.parent));
    const next = ({ requests }: File) =>
      requests.flatMap(r =>
        r.kind === "statement" || (r.kind === "require" && r.node && isOutside(r.node)) ? r.target : [],
      );
    return this.#reentered.getOrInsertComputed(file, () => {
      const modules = [...reach([file], next)].filter(other => other.format === "esm");
      return reach(modules, next).has(file);
    });
  }
  #reentered = new Map<File, boolean>();

  #nesting?: File[];
  /** The CommonJS files that may load a module while they are being imported. */
  get nesting() {
    const required = (file: File) => this.targetsOf(file, "require");
    return (this.#nesting ??= [...new Set(this.files.flatMap(file => this.targetsOf(file, "statement")))].filter(
      file =>
        (file.isOwn || this.mayBeReentered(file)) &&
        file.format === "cjs" &&
        reach([file], required)
          .values()
          .some(f => f.format === "esm" && f.dependencies.length),
    ));
  }
  /** Whether such a load may finish that of the entry, which then runs inside it. */
  get mayRunEntryInside() {
    const imported = withDependencies([this.entry]);
    return this.entry.format === "esm" && this.nesting.some(file => imported.has(file) && this.isCyclic(file));
  }

  /** The modules that a `require` may have to finish, and their awaits. Only expressions can become yields. */
  findStepped() {
    const required = this.files.flatMap(file => file.requests.filter(r => r.kind === "require" && r.node));
    const files = withDependencies(required.map(({ target }) => target)).difference(withDependencies([this.entry]));
    const stepped = new Map<File, Node[]>();
    for (const file of files) {
      const found = file.awaits ? file.body.flatMap(awaitsIn) : [];
      if (found.length && found.every(n => n.type === "AwaitExpression")) stepped.set(file, found);
    }
    return stepped;
  }

  /** For an unmarked file that may be loaded in both ways, the CommonJS form by that of an ES module. Only the first runs. */
  findTwins(requiresAnything: boolean) {
    const targets = new Set(this.files.flatMap(file => this.targetsOf(file, "statement", "require", "import")));
    const twins = new Map<File, File>();
    for (const file of this.files.filter(file => file.form === "import" && file.format === "esm")) {
      const twin = this.files.find(it => it.format === "cjs" && it.path === file.path && it.query === file.query)!;
      if (targets.has(twin) || (requiresAnything && twin.isOwn)) twins.set(file, twin);
    }
    return twins;
  }

  /** What may run in a thread that does not start at the entry. */
  #ofWorkers() {
    const scripts = this.workers.filter(file => file !== this.entry);
    const found = reach(scripts, file => this.targetsOf(file, "statement", "require", "import"));
    const computes = (file: File) => file.isOwn && file.origins && (file.computedImports.length || file.loaders.length);
    return found.values().some(computes) ? new Set(this.files) : found;
  }

  /** The ES modules that always run in the same order at the start. Their statements can be the program's own. */
  findFlat(twins: Map<File, File>) {
    const { entry, files } = this;
    const order = inOrder([entry]).filter(file => file.format === "esm");
    const deferred = files.flatMap(file => file.requests.flatMap(r => (r.isDeferred ? r.target : [])));
    if (deferred.length && order.some(file => file !== entry && (file.awaits || file.disposes))) return new Set<File>();
    const required = withDependencies([...deferred, ...files.flatMap(file => this.targetsOf(file, "require"))]).union(
      this.#ofWorkers(),
    );
    const imported = withDependencies(files.flatMap(file => this.targetsOf(file, "import")));
    // A module that waits holds up only those that import it, and not around a cycle.
    const awaitedBy = (file: File) => file.dependencies.filter(other => order.indexOf(other) < order.indexOf(file));
    // Its own import()s never do.
    const mayWaitForEntry = () =>
      imported.has(entry) &&
      withDependencies(files.flatMap(file => (file === entry ? [] : this.targetsOf(file, "import")))).has(entry) &&
      exportsLate(entry);
    const isOvertaken = (file: File, n: number) =>
      file.awaits &&
      (required.has(file) ||
        (file === entry
          ? files.some(other => this.targetsOf(other, "import").includes(entry)) || mayWaitForEntry()
          : this.isCyclic(file) ||
            order.slice(n).some(later => imported.has(later) || !reach([later], awaitedBy).has(file))));
    let end =
      this.startsWithJobs || this.mayRunEntryInside
        ? 0
        : order.findIndex((file, n) => isOvertaken(file, n) || (file.disposes && file !== entry)) >>> 0;
    for (let n = Math.min(end, order.length); n--;)
      if (order[n].dependencies.some(other => order.indexOf(other) >= end)) end = n;
    return new Set(order.slice(0, end).filter(file => !required.has(file) && !twins.has(file)));
  }
}
