// Bun runs the CommonJS files of a graph before any of its ES modules. A bundle runs each where it is imported.
// They only move ahead of the first module that could tell, since the build can run those before it by itself.

import { resolve } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { statementsOf } from "../parse";
import { children, isFunction, type Node } from "../scope";
import { applyEdits, type Edit } from "../sloppy";
import { reach } from "./graph";
import { sectionsOf } from "./sections";

/** What two modules can share without importing each other. */
const SHARED =
  /(?<![\w$.])(?:(?:process|console|Bun|global|self|window)[.[](?!env\.\w*NODE_ENV)|globalThis\b|(?:import|require|init)_[\w$]|typeof [A-Z]\w\w|Reflect\.\w*etadata|set(?:Timeout|Interval|Immediate)\(|queueMicrotask\(|(?:Object|Array|String|Number|Function|Promise|Symbol|Error|BigInt|Date|JSON|Math)\.[\w.]+ (?:\?\?|\|\|)?= )/;
const CHANGES =
  /\b(?:process\.env|global|globalThis|(?:Object|Array|String|Promise)\.prototype)(?:\.[\w$]+|\[.*\]) (?:\?\?|\|\|)?= /;
const WRAPPER = /^var ((?:require|init)_[\w$]+) = __(?:commonJS|esm)\w*\(.*/m;
const importsOf = (contents: Contents, path: string) =>
  contents.get(path)?.flatMap(({ file, kind }) => (kind === "import-statement" ? file : [])) ?? [];

export function importOrder(path: string, contents: Contents, seen = new Set([path]), order: string[] = []) {
  for (const file of importsOf(contents, path)) if (!seen.has(file)) importOrder(file, contents, seen.add(file), order);
  return (order.push(path), order);
}

export class Order {
  #contents: Contents;
  #scripts: Set<string>;
  #sections;
  #texts = new Map<string, string>();
  #shares = new Map<string, boolean>();
  #tells = new Map<string, boolean>();
  #wrappers = new Map<string, RegExpExecArray | null>();

  constructor(
    private source: string,
    metafile: Bun.BuildMetafile,
    private entry: string,
  ) {
    const inputs = Object.entries(metafile.inputs);
    this.#contents = contentsOf(metafile);
    this.#scripts = new Set(inputs.flatMap(([name, { format }]) => (format === "cjs" ? resolve(name) : [])));
    this.#sections = Map.groupBy(this.#scripts.size ? sectionsOf(source, metafile) : [], ({ path }) => path);
    for (const [path, list] of this.#sections)
      this.#texts.set(path, list.map(({ start, end }) => source.slice(start, end)).join(""));
  }
  #wrapperOf(path: string) {
    return this.#wrappers.getOrInsertComputed(path, () => WRAPPER.exec(this.#texts.get(path) ?? ""));
  }
  #mayShare(path: string) {
    return this.#shares.getOrInsertComputed(path, () =>
      this.#contents.has(path) ? SHARED.test(this.#texts.get(path) ?? "") : !/[:/](path|url)$/.test(path),
    );
  }
  /** Whether the top level of a file may touch what is shared. */
  #couldTell(path: string) {
    const text = this.#texts.get(path) ?? "";
    let isReached: boolean | undefined;
    const reaches = () => (isReached ??= importOrder(path, this.#contents).some(file => this.#mayShare(file)));
    const isOfBundler = (name = "") => /^(__(export|toESM|reExport)$|(require|init)_)/.test(name);
    const tells = (n: Node): boolean => {
      const callee = n.callee ?? n.tag;
      if (isFunction(n) || /^(Import|Export)\w*Declaration/.test(n.type) || isOfBundler(callee?.name)) return false;
      if (callee?.name?.startsWith("__esm")) return !!n.arguments[0].body && tells(n.arguments[0].body);
      if (/^(Await|Throw)/.test(n.type) || callee?.property?.name === "then") return true;
      const isPlain = /^(Object|Symbol|Math|Array|String|RegExp|(Weak)?(Map|Set)|\w+\dArray)$/.test(
        (callee?.object ?? callee)?.name,
      );
      if (callee && !isPlain && reaches()) return true;
      if ((n.id ?? n.left)?.name?.startsWith("import_")) return false;
      return SHARED.exec(text.substr(n.start, 80))?.index === 0 && !n.expression ? true : children(n).some(tells);
    };
    return this.#tells.getOrInsertComputed(path, () => statementsOf(text).some(tells));
  }
  /** The first module that could tell, and the CommonJS files that the bundle runs after it. */
  #overtaken(order: string[]) {
    const isScript = (path: string) => this.#scripts.has(path) && this.#texts.has(path);
    const before = order.slice(0, order.findLastIndex(isScript) + 1);
    const first = before.findIndex(path => !this.#scripts.has(path) && this.#couldTell(path));
    return { first: order[first], scripts: first < 0 ? [] : before.slice(first).filter(isScript) };
  }
  /** Those that have to move, but whose exports the bundler has made variables. */
  get unwrapped() {
    if (this.#scripts.values().every(path => !this.#texts.has(path) || this.#wrapperOf(path))) return [];
    const { scripts } = this.#overtaken(importOrder(this.entry, this.#contents));
    return scripts.filter(path => !this.#wrapperOf(path) && this.#couldTell(path));
  }
  /** Each stays where it is too. The second call only gives its exports. */
  get corrected() {
    if (!this.#scripts.size) return this.source;
    const [contents, edits] = [this.#contents, [] as Edit[]];
    const requests = [...contents.values()].flat().filter(({ kind }) => /^(dynamic-import|require-call)$/.test(kind));
    const imported = new Set([this.entry, ...requests.flatMap(i => (i.kind === "dynamic-import" ? i.file : []))]);
    const eager = importOrder(this.entry, contents);
    const roots = new Set([this.entry, ...requests.map(({ file }) => file)]).difference(this.#scripts);
    // Each root repeats the calls. If those could be many, only a file that changes something moves in a later graph.
    const later = this.#scripts.difference(new Set(eager));
    const isFew = (roots.size - 1) * later.size < 2000;
    const movable = new Set(later.values().filter(path => isFew || CHANGES.test(this.#texts.get(path) ?? "")));
    for (const root of movable.size ? roots : roots.intersection(new Set([this.entry]))) {
      const whole = root === this.entry ? eager : importOrder(root, contents, new Set([root, ...eager]));
      const order = whole.filter(path => !later.has(path) || movable.has(path));
      const wrapper = this.#wrapperOf(root);
      const { first, scripts: late } = this.#overtaken(order);
      if (!late.length || (!wrapper && root !== this.entry)) continue;
      const isAtStart = wrapper || this.#wrapperOf(first);
      // A synchronous load goes by breadth.
      const all = imported.has(root) ? order : [...reach([root], path => importsOf(contents, path))];
      const scripts = all.filter(path => this.#scripts.has(path) && order.includes(path));
      const flat = order.filter(path => this.#texts.has(path) && !this.#wrapperOf(path));
      const at = wrapper
        ? this.source.indexOf(wrapper[0], this.#sections.get(root)![0].start) + wrapper[0].length
        : isAtStart
          ? Math.min(...flat.map(path => this.#sections.get(path)![0].start))
          : this.#sections.get(first)!.at(-1)!.start;
      const calls = scripts.flatMap(path => {
        const name = this.#wrapperOf(path)?.[1];
        const isCalled = (from: string) =>
          importsOf(contents, from).includes(path) && this.#texts.get(from)?.includes(`${name}()`);
        return name && (wrapper || this.#sections.get(path)![0].start < at) && order.some(isCalled) ? `${name}();` : [];
      });
      if (!wrapper) edits.push([at, at, calls.map(call => `${call}\n`).join("")]);
      else if (wrapper[0].endsWith("{")) edits.push([at, at, calls.map(call => `\n  ${call}`).join("")]);
    }
    return applyEdits(this.source, edits);
  }
}
