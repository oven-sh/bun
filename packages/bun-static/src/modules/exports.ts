// Which namespaces of a bundle get the mark of src/namespaces.ts, and by which rules.

import { isBuiltin } from "node:module";
import { resolve } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { DESCRIBES, isPassed, Rule, rulesOf } from "../namespaces";
import { lastUpTo } from "../origins";
import { statementsOf } from "../parse";
import { boundNames, children, isFunction, type Node } from "../scope";
import { isTarget } from "./file";
import { reach } from "./graph";

/** Other than those with which a transpiler exports a variable or an import. */
const WRITTEN_GETTER =
  /\bget: (?!function(?: get)?\(\) \{\s*return [\w$]+(?:\.[\w$]+|\[k\d*\])?;\s*\}|all\d*\[name\d*\]|\(\) => from\d*\[key\d*\])|\bget\(\) \{|[{,]\s+get\s*[,}](?! = )|\.get = (?<!(?:exports\d*|prototype)\.get = )|\bProxy\b|__defineGetter__|getOwnPropertyDescriptors/;
const LITERAL_GETTER = /\bget [\w$["]/;
const FORWARDER = /\bget: function(?: get)?\(\) \{\s*return ([\w$]+)([.;])/g;
const VARIABLE = /\b(?:var|let|function\*?|class) ([\w$]+)|(?<![\w$.])([\w$]+) = /g;
const REQUIRED =
  /(?<![\w$.])([\w$]+) = (?:\/\*.*?\*\/ |[\w$.]*(?:_import|_interop|__toESM)\w*\()*(?:_*require|\(init_|__toCommonJS)/g;
/** Whether it may do more than read a variable of the file, or an export of another one. */
function hasWrittenGetter(text: string) {
  if (WRITTEN_GETTER.test(text) || (text.includes("get: all") && !text.includes("_export"))) return true;
  const isTranspiled = text.includes('"__esModule", {') && !/\.exports = (?!__toCommonJS)/.test(text);
  if (!isTranspiled && LITERAL_GETTER.test(text)) return true;
  const known = new Map<RegExp, Set<string>>();
  const namesBy = (pattern: RegExp) => new Set(text.matchAll(pattern).map(found => found[1] ?? found[2]));
  return text
    .matchAll(FORWARDER)
    .some(([, name, next]) => !known.getOrInsertComputed(next === "." ? REQUIRED : VARIABLE, namesBy).has(name));
}
/** To load a member of another one may start the engine. */
const SMALL_BUILTIN = /^(node:)?(os|path|url)$/;
const NAME = /(?:[\w$]|\\u\{\w+\})+/.source;
const WHOLE_NAME = RegExp(String.raw`(?<![\w$]|[^.]\.)${NAME}(?![\w$([\\]|\??\.(?!(?:then|catch|finally)\())`, "g");
const IMPORT = RegExp(String.raw` = __toESM\((?<=(${NAME}) = __toESM\()(${NAME})`, "g");
/** The bundler prints only ASCII. */
const escaped = (name: string) => name.replace(/[^\0-\x7f]/gu, c => `\\u{${c.codePointAt(0)!.toString(16)}}`);
const unescaped = (name: string) =>
  name.includes("\\") ? name.replace(/\\u\{(\w+)\}/g, (_, code) => String.fromCodePoint(parseInt(code, 16))) : name;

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
  #stars = new Map<string, { target: Node; from: Node }[]>();
  #parsed = new Map<number, Node>();
  #places?: Map<string, number[]>;
  /** The wrapper of the CommonJS file that a variable imports. */
  #imports?: Map<string, string>;
  #ownGetters = new Map<string, boolean>();
  #targets = new Map<string, string[]>();
  #rules = new Map<string, Rule>();
  #contents: Contents;
  #formats: Map<string, string | undefined>;

  /** Nothing if the program cannot tell. The bundler's helpers come before the first file. */
  static of(source: string, metafile: Bun.BuildMetafile, runsDisk: boolean) {
    const files = source.slice(Math.max(source.search(/\n\/[/*] (?!@bun)/), 0));
    if (/__(export|reExport|toESM)\(/.test(files) && (runsDisk || DESCRIBES.test(files)))
      return new MarkedNamespaces(source, metafile);
  }
  constructor(
    private source: string,
    metafile: Bun.BuildMetafile,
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
    if (from) this.#stars.getOrInsert(target.name, []).push({ target, from });
  }
  targetsOfStars = (name: string) => this.#stars.get(name)?.map(({ target }) => target) ?? [];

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
  #hasOwnGetters = (path: string) =>
    this.#ownGetters.getOrInsertComputed(path, () => {
      if (this.#requests(path).some(({ name }) => isBuiltin(name) && !SMALL_BUILTIN.test(name))) return true;
      const text = (this.#spans.get(path) ?? []).map(span => this.source.slice(...span)).join("\n");
      if (/\b(__require|__module|require)\((?!"(node:)?(os|path|url)")|\b(process|Bun|globalThis)[,;)]/.test(text))
        return true;
      return hasWrittenGetter(text);
    });
  /** For the getters of an import of a CommonJS file, which may lead to those of any file that it requires. */
  #ruleOfScript(path?: string): Rule {
    if (!path) return Rule.GETTER;
    return this.#rules.getOrInsertComputed(path, () => {
      if (reach([path], this.#next).values().some(this.#hasOwnGetters)) return Rule.GETTER;
      return this.#isInCycle(path) ? Rule.ONCE_DEFINED : Rule.DATA;
    });
  }
  #importedBy(name: string) {
    this.#imports ??= new Map(
      this.source.matchAll(IMPORT).map(([, name, wrapper]) => [unescaped(name), unescaped(wrapper)]),
    );
    return this.#imports.get(name);
  }
  /** For what is read from the result of an import. */
  #ruleOfMember({ name, callee, arguments: args }: Node) {
    const wrapper = callee?.name === "__toESM" ? args[0]?.callee?.name : this.#importedBy(name);
    return this.#ruleOfScript(this.#fileOf(wrapper)) && Rule.ONCE_DEFINED;
  }
  #ruleOf(value: Node): Rule {
    if (value.type === "MemberExpression") return this.#ruleOfMember(value.object);
    if (value.type === "Literal") return Rule.DATA;
    const { name } = value;
    if (!this.#fileOf(name)) return Rule.GETTER;
    const isNamespace = name.startsWith("exports_") || this.#importedBy(name) !== undefined;
    return isNamespace || this.#formats.get(this.#fileOf(name)) !== "esm" ? Rule.ONCE_DEFINED : Rule.DATA;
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
    const usual = Math.min(limit, ...(this.#stars.get(name) ?? []).map(({ from }) => this.#ruleOfMember(from)));
    return rulesOf(
      usual as Rule,
      this.#exports
        .get(name)
        ?.map(({ key, value: { body } }) => [
          key.name ?? key.value,
          mayBeCopied && this.#isAssigned(body) ? Rule.GETTER : (Math.min(limit, this.#ruleOf(body)) as Rule),
        ]),
    );
  }
  /** The same for the call of __toESM that starts there. */
  ofScript(path: string, at: number) {
    if (this.#isPassed(this.#nodeAt(at).parent)) return rulesOf(this.#ruleOfScript(path));
  }
}
