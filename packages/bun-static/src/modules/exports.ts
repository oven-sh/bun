// Which namespaces of a bundle get the mark of src/namespaces.ts, and by which rules.
// A descriptor calls only getters that read a variable or a member of a built-in module. Any code may have given a getter to the exports of a CommonJS file.

import { resolve } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { DESCRIBES, isPassed, Rule, ruleForBuiltins, rulesOf } from "../namespaces";
import { lastUpTo } from "../origins";
import { statementsOf } from "../parse";
import { boundNames, children, isFunction, type Node } from "../scope";
import { isTarget } from "./file";
import { reach } from "./graph";
import { helpersOf } from "./names";

const NAME = /(?:[\w$]|\\u\{\w+\})+/.source;
const WHOLE_NAME = RegExp(String.raw`(?<![\w$]|[^.]\.)${NAME}(?![\w$([\\]|\??\.(?!(?:then|catch|finally)\())`, "g");
const IMPORT = RegExp(String.raw` = __toESM\((?<=(${NAME}) = __toESM\()`, "g");
/** The bundler prints only ASCII. */
const escaped = (name: string) => name.replace(/[^\0-\x7f]/gu, c => `\\u{${c.codePointAt(0)!.toString(16)}}`);
/** What looks like a name may be in a string, with anything between the braces. */
const CODE_POINT = /\\u\{(10[\da-fA-F]{4}|[\da-fA-F]{1,5})\}/g;
const unescaped = (name: string) =>
  name.includes("\\") ? name.replace(CODE_POINT, (_, code) => String.fromCodePoint(parseInt(code, 16))) : name;

export class MarkedNamespaces {
  /** Whether a module whose namespace has the mark is required. */
  hasRequired = false;
  /** Of the statements in files. */
  #starts: number[] = [];
  #files: string[] = [];
  #spans = new Map<string, [number, number][]>();
  /** The statement for each name of the top level, but for imports. */
  #declarations = new Map<string, number>();
  /** By namespace, where it gets its names. */
  #exports = new Map<string, Node[]>();
  #stars = new Map<string, Node[]>();
  #starSources = new Map<string, string[]>();
  #parsed = new Map<number, Node>();
  #places?: Map<string, number[]>;
  /** The variables that import a CommonJS file. */
  #imports?: Set<string>;
  #targets = new Map<string, string[]>();
  #contents: Contents;
  #formats: Map<string, string | undefined>;

  /** Nothing if the program cannot tell. The bundler's helpers come before the first file. */
  static of(source: string, metafile: Bun.BuildMetafile, runsDisk: boolean, sealed?: boolean) {
    const files = source.slice(helpersOf(source).length);
    if (/__(export|reExport|toESM)\(/.test(files) && (runsDisk || DESCRIBES.test(files)))
      return new MarkedNamespaces(source, metafile, ruleForBuiltins(sealed));
  }
  constructor(
    private source: string,
    metafile: Bun.BuildMetafile,
    private builtinRule: Rule,
  ) {
    this.#contents = contentsOf(metafile);
    this.#formats = new Map(Object.entries(metafile.inputs).map(([name, { format }]) => [resolve(name), format]));
  }
  add(s: Node, file: string) {
    const n = this.#files.push(file) - 1;
    (this.#starts.push(s.start), this.#spans.getOrInsert(file, []).push([s.start, s.end]));
    for (const d of s.declarations ?? (s.id ? [s] : []))
      for (const { name } of boundNames(d.id)) this.#declarations.set(name, n);
    const { callee, arguments: args } = s.expression ?? {};
    if (callee?.name === "__export" && args[1]?.properties) this.#exports.set(args[0].name, args[1].properties);
  }
  /** A call of __reExport. */
  addStar({ arguments: [target, from] }: Node) {
    if (!from) return;
    this.#stars.getOrInsert(target.name, []).push(target);
    this.#starSources.getOrInsert(target.name, []).push(from.name ?? "");
  }
  targetsOfStars = (name: string) => this.#stars.get(name) ?? [];

  /** The innermost node there, with its parents. */
  #nodeAt(at: number) {
    const start = this.#starts[lastUpTo(this.#starts, at)];
    let n = this.#parsed.getOrInsertComputed(start, () => statementsOf(this.source, start).next().value);
    for (let next; (next = children(n).findLast(c => c.start <= at && at < c.end)); n = next) next.parent = n;
    return n;
  }
  /** Where more than a member of it is used. Other variables of that name count too. */
  *#uses(name: string, from = this.#starts[0], to = Infinity) {
    if (!this.#places) {
      this.#places = new Map();
      for (const { 0: found, index } of this.source.matchAll(WHOLE_NAME))
        if (this.#declarations.has(unescaped(found))) this.#places.getOrInsert(unescaped(found), []).push(index);
    }
    const places =
      to === Infinity
        ? (this.#places.get(name) ?? [])
        : this.source
            .slice(from, to)
            .matchAll(RegExp(`(?<![\\w$])${RegExp.escape(escaped(name))}(?![\\w$])`, "g"))
            .map(({ index }) => from + index);
    for (const at of places) {
      const n = at >= from && this.#nodeAt(at);
      if (n?.name === name) yield n;
    }
  }
  #isPassed = (n: Node) =>
    isPassed(n, ({ start }) => {
      const id = this.#nodeAt(start);
      const isDeclared = id.parent.left !== id;
      let scope;
      for (let p = id; (p = p.parent) && !(scope && isDeclared);) if (isFunction(p)) scope = p;
      if (scope && (isDeclared || !this.#declarations.has(id.name))) return this.#uses(id.name, scope.start, scope.end);
      return this.#declarations.has(id.name) ? this.#uses(id.name) : undefined;
    });

  #fileOf = (name?: string) => this.#files[this.#declarations.get(name!)!];
  #requests = (path: string) => this.#contents.get(path)?.filter(({ kind }) => kind !== "dynamic-import") ?? [];
  #next = (path: string) => this.#targets.getOrInsertComputed(path, () => this.#requests(path).map(({ file }) => file));
  #isInCycle = (path: string) => reach(this.#next(path), this.#next).has(path);
  #isImport(name: string) {
    this.#imports ??= new Set(this.source.matchAll(IMPORT).map(found => unescaped(found[1])));
    return this.#imports.has(name);
  }
  /** Whether all that its stars add comes from outside of the bundle. */
  #hasOnlyOuterStars(name: string) {
    const next = (from: string) => this.#starSources.get(from) ?? [];
    return [...reach(next(name), next)].every(from => from && (!this.#fileOf(from) || this.#starSources.has(from)));
  }
  #ruleOf(value: Node, limit: Rule): Rule {
    if (value.type === "Literal") return limit;
    const { name } = value;
    if (!this.#fileOf(name)) return name ? this.builtinRule : Rule.GETTER;
    const isNamespace = name.startsWith("exports_") || this.#isImport(name);
    return isNamespace || this.#formats.get(this.#fileOf(name)) !== "esm" ? Rule.ONCE_DEFINED : limit;
  }
  /** Other than by one statement in the body of its module. */
  #isAssigned({ name }: Node) {
    const spans = this.#spans.get(this.#fileOf(name));
    const stores = spans ? this.#uses(name, spans[0][0], spans.at(-1)![1]).filter(isTarget).take(2).toArray() : [];
    let f = stores[0];
    while (f && !isFunction(f)) f = f.parent;
    return stores.length > 1 || (!!f && f.parent?.callee?.name !== "__esm");
  }

  /** The rules for a namespace that the bundler has declared, if it needs the mark. */
  ofModule(name: string) {
    const [file, uses] = [this.#fileOf(name), [...this.#uses(name)]];
    const isRequire = (n: Node) => n.parent.callee?.name === "__toCommonJS";
    // Otherwise it stands for what a `require` gives.
    const isModule = this.#formats.get(file) === "esm" || (!/\.[cm]?[jt]sx?$/.test(file) && !uses.some(isRequire));
    const passed = file && isModule ? uses.filter(this.#isPassed) : [];
    if (!passed.length) return;
    this.hasRequired ||= uses.some(isRequire);
    // In Bun it then has __esModule, so Babel's helper returns it. Here that makes a copy, which has to follow the variables.
    const mayBeCopied =
      uses.some(isRequire) && !passed.every(isRequire) && this.source.includes(".__esModule", this.#starts[0]);
    const limit = this.#isInCycle(file) ? Rule.ONCE_DEFINED : Rule.DATA;
    const usual = !this.#stars.has(name) ? limit : this.#hasOnlyOuterStars(name) ? this.builtinRule : Rule.GETTER;
    return rulesOf(
      usual,
      this.#exports
        .get(name)
        ?.map(({ key, value: { body } }) => [
          key.name ?? key.value,
          mayBeCopied && this.#isAssigned(body) ? Rule.GETTER : this.#ruleOf(body, limit),
        ]),
    );
  }
  /** The same for the call of __toESM that starts there. That makes data of all values that it can read without a getter. */
  ofScript(at: number) {
    if (this.#isPassed(this.#nodeAt(at).parent)) return rulesOf(Rule.GETTER);
  }
}
