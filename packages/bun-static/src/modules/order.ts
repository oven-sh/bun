// Bun runs the CommonJS files of a graph before any of its ES modules. A bundle runs each where it is imported.
// Those of the entry's graph only move ahead of the first module that could tell, since the build can run those before it by itself.
// Those of a later graph run where that is asked for. Inside of its wrapper, they would hide its imports from the outline of parts.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { isInModulePackage, nearest, returns } from "../loader";
import { expressionAt, statementsOf } from "../parse";
import { AHEAD, children, isFunction, type Node } from "../scope";
import { findInCode, hasInCode, testForCode } from "../skim";
import { applyEdits, saysUseStrict, WITH, type Edit } from "../sloppy";
import { AwaitingModules, HAS_CONTEXTS, LEAVE_CONTEXT, unitsIn, unitsReached } from "./awaits";
import { cyclesIn, waysIntoCycles, withBarrels } from "./cycles";
import { reach } from "./graph";
import { sectionsOf, type Section } from "./sections";

/** What two modules can share without importing each other. */
const SHARED =
  /(?:process|console|Bun|global|self|window)[.[](?!env\.\w*NODE_ENV)|globalThis\b|(?:import|require|init)_[\w$]|typeof [A-Z]\w\w|Reflect\.\w*etadata|set(?:Timeout|Interval|Immediate)\(|queueMicrotask\(|(?:Object|Array|String|Number|Function|Promise|Symbol|Error|BigInt|Date|JSON|Math)\.[\w.]+ (?:\?\?|\|\|)?= /;
/** The name of a global or a member of a built-in that gets a value. */
const ADDED =
  /\b(?:global|globalThis|(Object|Array|String|Number|Function|Promise|Symbol|RegExp|Map|Set|BigInt|Date|JSON|Math)(\.prototype)?)(?:\.([\w$]+) (?:\?\?|\|\|)?= |, "([\w$]+)", \{)/g;
const WHOLE_BUILTIN = /\bimport (?:\* as )?([\w$]+)(?:, .*)? from "(?!(?:node:)?(?:path|url)")/gm;
const WRAPPER = /^var ((?:require|init)_(?:[\w$]|\\u\{\w+\})+) = +(?:__(?:commonJS|esm)\w*\(.*|\(\) => \{\};)/m;
const CALL = /\b(?:require|init)_(?:[\w$]|\\u\{\w+\})+(?=\(\)|,?\n)/g;
/** The bundler tries again if a wrapper that awaits is still on the stack. */
const REQUEST =
  /\((init_(?:[\w$]|\\u\{\w+\})+)\(\) \|\| Promise\.resolve\(\)\.then\(\1\)\)|(?<![\w$.])((?:require|init)_(?:[\w$]|\\u\{\w+\})+)\(\)(?! \{)/g;
const PLAIN_REQUEST =
  /\bPromise\.resolve\(\)(?=\.then\(\(\) => (?:\(|__toESM\()?((?:require_|init_|exports_)(?:[\w$]|\\u\{\w+\})+|\{\}\)))/g;
export const importsOf = (contents: Contents, path: string) =>
  contents.get(path)?.flatMap(({ file, kind }) => (kind === "import-statement" ? file : [])) ?? [];

/** Each after those that it leads to. */
export function postorder<T>(roots: Iterable<T>, next: (from: T) => Iterable<T>) {
  const [seen, order, path, rests] = [new Set<T>(), [] as T[], [] as T[], [Iterator.from(roots)]];
  while (rests.length) {
    const { done, value } = rests.at(-1)!.next();
    if (done) (rests.pop(), path.length && order.push(path.pop()!));
    else if (!seen.has(value)) (seen.add(value), path.push(value), rests.push(Iterator.from(next(value))));
  }
  return order;
}
export const importOrder = (path: string, contents: Contents) => postorder([path], from => importsOf(contents, from));

/** An import takes a file for an ES module unless it has a sign of CommonJS, whatever its extension. */
function isMarked(path: string, text: string) {
  const wrapper = WRAPPER.exec(text);
  if (!wrapper || !existsSync(path)) return true;
  const written = readFileSync(path, "utf8");
  if (!wrapper[0].includes("function() {") && /\b(exports|module|this)\b/.test(written)) return true;
  const seemsScript =
    /require|__(dir|file)name/.test(text.slice(wrapper.index + wrapper[0].length)) ||
    saysUseStrict(written) ||
    /"type":\s*"commonjs"/.test(nearest("package.json", path));
  if ((seemsScript && !/\.m[jt]s$/.test(path) && !isInModulePackage(path)) || hasInCode(text, WITH)) return true;
  const [statement] = statementsOf(text, wrapper.index);
  return returns(statement.declarations[0].init.arguments[0].body);
}

export interface Module {
  path: string;
  sections: Section[];
  text: string;
  wrapper?: string;
  /** Those that the bundle runs for it. */
  imports: Module[];
  /** Only a CommonJS file that a statement imports has one. */
  bit?: bigint;
  /** The bits of its graph. */
  scripts: bigint;
}

export class Order {
  #contents: Contents;
  #modules = new Map<string, Module>();
  #shares = new Map<string, boolean>();
  #shared?: RegExp;
  #eager: Module[] = [];
  /** Whether a wrapper awaits. Those of a file that is a bundle itself do not count. */
  #awaits: boolean;
  #hasContexts: boolean;

  constructor(
    private source: string,
    metafile: Bun.BuildMetafile,
    entry: string,
    forCycles?: Contents,
  ) {
    const [contents, modules] = [(this.#contents = forCycles ?? contentsOf(metafile)), this.#modules];
    const imported = new Set(contents.keys().flatMap(path => importsOf(contents, path)));
    const scripts = Object.entries(metafile.inputs)
      .flatMap(([name, { format }]) => (format === "cjs" ? resolve(name) : []))
      .filter(path => imported.has(path));
    const helpers = source.slice(0, Math.max(source.search(/\n\/[/*] (?!@bun)/), 0));
    this.#awaits = helpers.includes("var __esm = ") && source.includes(" = __esm(async ");
    this.#hasContexts =
      source.search(PLAIN_REQUEST) >= 0 && HAS_CONTEXTS.test(source) && !/__later(?!\.markNamespace\?)/.test(source);
    if (!(scripts.length || this.#awaits || this.#hasContexts || forCycles) || !contents.has(entry)) return;
    // Those sections are parsed, so one must not start in a template.
    const isCode = this.#awaits || forCycles ? testForCode(source) : undefined;
    const all = Map.groupBy(sectionsOf(source, metafile, isCode), ({ path }) => path);
    for (const path of contents.keys()) {
      const sections = all.get(path) ?? [];
      const text = sections.map(({ start, end }) => source.slice(start, end)).join("");
      const [wrapper] = isCode ? findInCode(text, RegExp(WRAPPER, "gm")) : [WRAPPER.exec(text)];
      modules.set(path, { path, sections, text, wrapper: wrapper?.[1], imports: [], scripts: 0n });
    }
    for (const [n, m] of scripts.map(path => modules.get(path)!).entries())
      if (m.text && isMarked(m.path, m.text)) m.scripts = m.bit = 1n << BigInt(n);
    const byWrapper = new Map(modules.values().map(m => [m.wrapper, m]));
    for (const m of modules.values()) {
      const stated = importsOf(contents, m.path).flatMap(path => modules.get(path) ?? []);
      if (!stated.length) continue;
      const called = new Set(m.text.match(CALL));
      m.imports = stated.filter(({ wrapper }) => !wrapper || called.has(wrapper));
      // The bundler passes over a file that only exports what others have, if its package has no side effects.
      for (const { file } of contents.get(m.path)!) called.delete(modules.get(file)?.wrapper!);
      for (const name of called)
        if (name.startsWith("init_") && byWrapper.has(name) && m.text.includes(name + "();"))
          m.imports.push(byWrapper.get(name)!);
    }
    this.#eager = postorder([modules.get(entry)!], m => m.imports);
  }
  /** The files that the bundler must not pass over. */
  static waysIn(source: string, metafile: Bun.BuildMetafile, entry: string) {
    const contents = withBarrels(contentsOf(metafile));
    if (!contents.has(entry) || !cyclesIn(contents).cycles.length) return new Set<string>();
    return waysIntoCycles(contents, new Order(source, metafile, entry, contents).#modules, entry);
  }
  /** The files that may run as those of the entry's graph do. */
  #belowScripts() {
    return reach(
      this.#eager.flatMap(m => (m.bit ? m.path : [])),
      path => this.#contents.get(path)?.flatMap(i => (i.kind === "dynamic-import" ? [] : i.file)) ?? [],
    );
  }
  #findShared() {
    const names = new Set<string>();
    for (const path of this.#belowScripts())
      for (const [, holder, inner, key, quoted] of this.#modules.get(path)?.text.matchAll(ADDED) ?? []) {
        const [name, builtin] = [key ?? quoted, globalThis[holder as "Object"]];
        // A polyfill leaves what is there.
        if (
          holder
            ? !(name in (inner ? (builtin.prototype ?? {}) : builtin))
            : !/^[A-Z]/.test(name) || !(name in globalThis)
        )
          names.add((holder ? "(?<![\\w$])" : "(?<![\\w$.])") + RegExp.escape(name) + "(?![\\w$])");
      }
    return RegExp(["(?<![\\w$.])(?:" + SHARED.source + ")", ...names].join("|"));
  }
  #mayShare(path: string) {
    return this.#shares.getOrInsertComputed(path, () =>
      this.#modules.has(path) ? this.#shared!.test(this.#modules.get(path)!.text) : !/[:/](path|url)$/.test(path),
    );
  }
  /** Whether the top level of a file may touch what is shared. */
  #couldTell({ path, text, wrapper }: Module) {
    if (wrapper?.startsWith("require_")) return true;
    const shared = RegExp((this.#shared ??= this.#findShared()), "y");
    const builtins = new Set(text.matchAll(WHOLE_BUILTIN).map(([, name]) => name));
    let isReached: boolean | undefined;
    const reaches = () => (isReached ??= importOrder(path, this.#contents).some(file => this.#mayShare(file)));
    const isOfBundler = (name = "") => /^(__(export|toESM|reExport)$|(require|init)_)/.test(name);
    const tells = (n: Node): boolean => {
      const callee = n.callee ?? n.tag;
      if (isFunction(n) || /^(Import|Export)\w*Declaration/.test(n.type)) return false;
      if (isOfBundler(callee?.name))
        return callee.name[0] !== "_" && this.#contents.get(path)!.some(i => i.kind === "require-call");
      if (callee?.name?.startsWith("__esm")) return !!n.arguments[0].body && tells(n.arguments[0].body);
      if (/^(Await|Throw)/.test(n.type) || callee?.property?.name === "then" || builtins.has(n.name)) return true;
      const isPlain = /^(Object|Symbol|Math|Array|String|RegExp|(Weak)?(Map|Set)|\w+\dArray)$/.test(
        (callee?.object ?? callee)?.name,
      );
      if (callee && !isPlain && reaches()) return true;
      if ((n.id ?? n.left)?.name?.startsWith("import_")) return false;
      shared.lastIndex = n.start;
      return (!n.expression && shared.test(text)) || children(n).some(tells);
    };
    return statementsOf(text).some(tells);
  }
  /** The first module that could tell, and all that the bundle runs from there to its last CommonJS file. */
  #overtaken() {
    const before = this.#eager.slice(0, this.#eager.findLastIndex(m => m.bit) + 1);
    return before.slice(before.findIndex(m => !m.bit && this.#couldTell(m)) >>> 0);
  }
  /** Those that have to move, but whose exports the bundler has made variables. */
  get unwrapped() {
    const isFlat = (m: Module) => m.bit && !m.wrapper;
    if (!this.#eager.some(isFlat)) return [];
    return this.#overtaken().flatMap(m => (isFlat(m) && this.#couldTell(m) ? m.path : []));
  }
  #editsOfEntry(): Edit[] {
    const [[first], entry] = [this.#overtaken(), this.#eager.at(-1)!];
    if (!first) return [];
    const flat = this.#eager.filter(m => m.text && !m.wrapper);
    const at = entry.wrapper
      ? Math.max(...["", "await "].map(word => this.source.lastIndexOf(`\n${word}${entry.wrapper}();`))) + 1
      : first.wrapper
        ? (flat.findLast(m => m.bit && this.#eager.indexOf(m) < this.#eager.indexOf(first))?.sections.at(-1)!.end ??
          flat.reduce((at, m) => Math.min(at, m.sections[0].start), Infinity))
        : first.sections.at(-1)!.start;
    const scripts = this.#eager.filter(m => m.bit && m.wrapper && m.sections.at(-1)!.start < at);
    return [[at, at, scripts.map(m => `${AHEAD}: ${m.wrapper}();\n`).join("")]];
  }
  /** Those of the bits, in the order in which Bun runs them. A synchronous load goes by breadth. */
  #scriptsOf(root: Module, bits: bigint, isRequired: boolean) {
    const found: Module[] = [];
    function* next(m: Module) {
      if (m.bit && m.bit & bits) (found.push(m), (bits ^= m.bit));
      for (const other of m.imports) if (other.scripts & bits) yield other;
    }
    isRequired ? reach([root], m => [...next(m)]) : postorder([root], next);
    return found.filter(m => m.wrapper);
  }
  #findAwaiting() {
    const { source } = this;
    const modules = this.#awaits ? [...this.#modules.values()] : [];
    const headOf = (m: Module) => `var ${m.wrapper} = __esm(async `;
    const found = new AwaitingModules(
      source,
      modules.flatMap(m => (m.text.includes(headOf(m)) ? m.wrapper! : [])),
    );
    for (const m of modules) {
      const isEntry = m === this.#eager.at(-1) && found.has(m.wrapper);
      if (!found.has(m.wrapper) && !m.text.match(CALL)?.some(found.has)) continue;
      const stated = m.imports.flatMap(other => other.wrapper ?? []);
      for (const { start, end } of m.sections) {
        if (found.has(m.wrapper))
          for (const s of statementsOf(source, start, end))
            if (found.nameOf(s.declarations?.[0].id) === m.wrapper) found.addWrapped(s, stated);
        if (isEntry || !found.has(m.wrapper))
          found.addFlat(statementsOf(source, start, end), isEntry ? [m.wrapper!] : stated);
      }
    }
    return found;
  }
  /** Tells which of those modules seem to await the import() at a position. */
  #findWaiting({ awaiting }: AwaitingModules) {
    const [units, reached] = [new Map<Module, ReturnType<typeof unitsIn>>(), new Map<Module, Set<unknown>>()];
    const statementsIn = (m: Module) => m.sections.values().flatMap(s => statementsOf(this.source, s.start, s.end));
    const unitsFor = (m: Module) => units.getOrInsertComputed(m, () => unitsIn(this.source, statementsIn(m)));
    const named = (m: Module) => this.#contents.get(m.path)!.flatMap(({ file }) => this.#modules.get(file) ?? []);
    const candidates = [...this.#modules.values()]
      .filter(m => awaiting.has(m.wrapper!))
      .map(m => ({ m, loaded: reach([m], named) }));
    const graphs = new Map<Module, Set<Module>>();
    return (from: Module, root: Module, at: number) =>
      candidates.flatMap(({ m, loaded }) => {
        if (m === root || !loaded.has(from)) return [];
        if (!graphs.getOrInsertComputed(root, () => reach([root], m => m.imports)).has(m)) return [];
        const found = reached.getOrInsertComputed(m, () =>
          unitsReached(
            unitsFor(m).filter(unit => unit.awaits),
            [...loaded].flatMap(unitsFor),
          ),
        );
        return unitsFor(from).some(unit => unit.start <= at && at < unit.end && found.has(unit)) ? m.wrapper! : [];
      });
  }
  /** Tells how many levels of files an import() may have to read. Bun has no steady order among deeper graphs. */
  #findDepths() {
    const eager = new Set(this.#eager.map(m => m.path));
    return ({ path }: Module) => {
      const seen = new Set<string>();
      const isNew = (path: string) => !eager.has(path) && !seen.has(path) && seen.add(path);
      let depth = 0;
      for (let level = [path].filter(isNew); level.length && ++depth < 4;)
        level = level.flatMap(from => importsOf(this.#contents, from)).filter(isNew);
      return depth;
    };
  }
  #editsOfRequests(): Edit[] {
    const [modules, edits] = [postorder(this.#modules.values(), m => m.imports), [] as Edit[]];
    const importers = new Map(modules.map(m => [m, [] as Module[]]));
    for (const m of modules) for (const other of m.imports) importers.get(other)!.push(m);
    const work = new Set(modules);
    for (const m of work) {
      work.delete(m);
      for (const other of importers.get(m)!) if (other.scripts !== (other.scripts |= m.scripts)) work.add(other);
    }

    let [stem, added] = ["__importScript", ""];
    while (this.source.includes(stem)) stem += "_";
    const names = new Map<string, string>();
    const declare = (key: string, declaration: (name: string) => string) =>
      names.getOrInsertComputed(key, () => ((added += declaration(stem + names.size)), stem + names.size));
    // One that has thrown does not run again, as it would for `require`. The others still run, and the first error counts.
    const stepOf = ({ wrapper }: Module) =>
      declare(
        wrapper!,
        f =>
          `var ${f}Failure;\nfunction ${f}(first) { try { ${f}Failure || ${wrapper}(); } catch (error) { ${f}Failure = [error]; } return first || ${f}Failure; }\n`,
      );
    const joined = (steps: string[]) =>
      declare(
        `${steps}`,
        f => `function ${f}() { var e; ${steps.map(s => `e = ${s}(e); `).join("")}if (e) throw e[0]; }\n`,
      ) + "()";

    const [early, awaited] = [this.#belowScripts(), this.#findAwaiting()];
    const [waitingAt, depthOf] = [this.#findWaiting(awaited), this.#findDepths()];
    const laterOf = ({ path }: Module) =>
      this.#contents.get(path)!.flatMap(i => (i.kind === "dynamic-import" && this.#modules.get(i.file)) || []);
    const takesTurns = this.#awaits && modules.flatMap(laterOf).some(m => awaited.has(m.wrapper));
    for (const from of modules) {
      const later = takesTurns || this.#hasContexts ? laterOf(from) : [];
      for (const { start, end } of later.length ? from.sections : [])
        for (const { 0: call, 1: name, index } of findInCode(this.source.slice(start, end), PLAIN_REQUEST)) {
          const root = later.find(m => m.wrapper === name);
          const at = start + index + call.length;
          if (takesTurns && (root || !/^(require|init)_/.test(name)))
            edits.push([start + index, at, awaited.turn(root ? depthOf(root) : 0)]);
          if (!root || !this.#hasContexts) continue;
          const { body } = expressionAt(this.source, at + ".then(".length, end - at);
          // That is a `require` in a job.
          if (name.startsWith("require_") && body.callee?.name === name) continue;
          const [open, close] = body.expressions ? ["", ""] : "()";
          edits.push([body.start, body.start, `${open}${LEAVE_CONTEXT}, `], [body.end, body.end, close]);
        }
      const sites = new Map<string, [Module, string?]>();
      for (const { file, kind } of this.#contents.get(from.path)!) {
        const [root, isRequired] = [this.#modules.get(file), kind === "require-call"];
        if (!root?.wrapper || root.bit || !(isRequired || kind === "dynamic-import")) continue;
        // Those of its own graph have run before it can ask.
        const done = from.scripts | (isRequired && early.has(from.path) ? 0n : this.#eager.at(-1)!.scripts);
        const scripts = this.#scriptsOf(root, root.scripts & ~done, isRequired);
        if (scripts.length) sites.getOrInsertComputed(root.wrapper, () => [root, joined(scripts.map(stepOf))]);
        else if (awaited.has(root.wrapper)) sites.set(root.wrapper, [root]);
      }
      for (const { start, end } of sites.size ? from.sections : [])
        for (const { 0: call, 1: retried, 2: name = retried, index } of findInCode(
          this.source.slice(start, end),
          REQUEST,
        )) {
          if (!sites.has(name)) continue;
          const [[root, scripts], at] = [sites.get(name)!, start + index];
          const text = awaited.has(name)
            ? awaited.request(name, depthOf(root), from.wrapper, waitingAt(from, root, at), scripts)
            : `(${scripts}, ${call})`;
          edits.push([at, at + call.length, text]);
        }
    }
    // Such a wrapper no longer runs its imports. If a call of one is left, all stay as the bundler has made them.
    if (this.#awaits) {
      const rest = applyEdits(this.source, [...awaited.edits, ...edits]);
      const isCode = testForCode(rest);
      if (rest.matchAll(REQUEST).some(({ 1: retried, 2: name = retried, index }) => awaited.has(name) && isCode(index)))
        return ((this.#awaits = false), this.#editsOfRequests());
    }
    const top = modules.reduce((at, m) => Math.min(at, m.sections[0]?.start ?? at), this.source.length);
    added += awaited.declarations;
    return [[top, top, added && "\n" + added] as Edit, ...awaited.edits, ...edits];
  }
  /** Each stays where it is too. The second call only gives its exports. */
  get corrected() {
    if (!this.#eager.length) return this.source;
    return applyEdits(this.source, [...this.#editsOfRequests(), ...this.#editsOfEntry()]);
  }
}
