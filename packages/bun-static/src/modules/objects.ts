// Gives a bundle the module objects that relatives.ts asks for.

import { relative } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { virtualPath } from "../loader";
import { mentions, statementsOf } from "../parse";
import { boundNames, children, type Node } from "../scope";
import { resolveAlone, type Edit } from "../sloppy";
import { importOrder } from "./order";
import { loaderDeclarations, loaderFor } from "./output";
import { evaluatesModule, Relatives, SHOW_MAIN, SOURCES } from "./relatives";
import { sectionsOf, type Section } from "./sections";

/** Only a file that is described has a `make`, or is given a parent. */
const helperFor = (hasChildren: boolean) => `(cb, make, mod) => (parent) => {
  if (!mod) try { cb((mod = make ? make(parent) : { exports: {} }).exports, mod, mod); } catch (error) { mod = undefined; throw error; }
  ${hasChildren ? "if (parent?.children && !parent.children.includes(mod)) parent.children.push(mod);\n  " : ""}return mod.exports;
}`;
const isLoader = (n: Node) => n.name === "__require" || /^__requireValue\d*$/.test(n.callee?.name);
const declares = (n: Node, name?: string): boolean =>
  [n.params ?? [], n.type === "BlockStatement" ? n.body.flatMap((s: Node) => s.declarations ?? []) : []]
    .flat()
    .some(d => boundNames(d.id ?? d).some(id => id.name === name));

export class ModuleObjects {
  #relatives: Relatives;
  #contents: Contents;
  #sections?: Map<string, Section[]>;
  #matters: (n: Node) => boolean;
  #edits: Edit[] = [];
  #wrappers = new Map<string, { name: string; params: string[]; start: number; inside: number; end: number }>();
  #calls: { from: string; name: string; end: number; isWrapped: boolean; isImport: boolean }[] = [];
  #hasMain: boolean;
  /** The files whose exports the bundler has made variables, although a module object may show them. */
  unwrapped: string[] = [];

  constructor(
    private source: string,
    private metafile: Bun.BuildMetafile,
    private entry: string,
    { assets = [] as string[], forwarding = new Map<string, string[]>() } = {},
  ) {
    this.#contents = contentsOf(metafile);
    this.#matters = mentions(source, SOURCES);
    const hasMain = (this.#hasMain = this.#isCommonJS(entry));
    const requests = new Map(
      this.#contents
        .entries()
        .map(([path, list]) => [
          path,
          list.map(({ name, file, kind }) => ({ name, file, isRequired: kind === "require-call" })),
        ]),
    );
    this.#relatives = new Relatives({
      entry,
      hasMain,
      hasAssets: assets.length > 0,
      forwarding,
      requests,
      textOf: this.#textOf,
    });
  }
  #isCommonJS = (path: string) => this.metafile.inputs[relative("", path)]?.format === "cjs";
  #textOf = (path: string) => {
    this.#sections ??= Map.groupBy(sectionsOf(this.source, this.metafile), section => section.path);
    return (this.#sections.get(path) ?? []).map(({ start, end }) => this.source.slice(start, end)).join("");
  };

  /** Few statements are worth resolving. */
  #mayAsk(path: string, n: Node, p: Node, module?: string): boolean {
    if (!this.#matters(n) || (p.operator === "typeof" && n.name)) return false;
    if (!p.computed && !p.shorthand && n === (p.property ?? p.key)) return false;
    if (module && n.name === module)
      return !(p.test === n || (p.operator === "&&" && p.left === n) || p.property?.value === "exports");
    if (isLoader(n)) return this.#hasMain && p.callee !== n && p.object !== n;
    if (this.#relatives.namesMain(n, p, path) || evaluatesModule(n, this.source) || n.key?.name === "mainModule")
      return true;
    if (declares(n, module)) module = undefined;
    return children(n).some(child => this.#mayAsk(path, child, n, module));
  }
  /** A statement of the top level, and the function of a CommonJS file if it declares one. */
  add(s: Node, path: string, wrapper?: Node) {
    const { source } = this;
    if (wrapper) {
      const [{ start, end, body }, params] = [wrapper, wrapper.params.map((param: Node) => param.name)];
      this.#wrappers.set(path, { name: s.declarations[0].id.name, params, start, inside: body.start, end });
    }
    if (!this.#matters(s)) return;
    if (!path.includes("/node_modules/")) this.#relatives.noteStrings(path, source.slice(s.start, s.end));
    const statements: Node[] = wrapper ? wrapper.body.body : [s];
    if (!statements.some(n => this.#mayAsk(path, n, s, wrapper?.params[1]?.name))) return;
    const parsed = statementsOf(source, s.start).next().value;
    const copy = resolveAlone(parsed.declaration ?? parsed);
    const module = wrapper && copy.declarations[0].init.arguments[0].params[1]?.v;
    const kindOf = (n: Node) =>
      n.isUse && module && n.v === module
        ? "module"
        : isLoader(n) && (n.callee || (n.isUse && !n.v))
          ? "require"
          : undefined;
    const edits = this.#relatives.follow(
      path,
      source,
      [copy],
      this.#matters,
      kindOf,
      v => v.scope === copy.parent.scope,
    );
    this.#edits.push(...edits);
  }
  /** A call of the function of a CommonJS file. */
  addCall({ callee: { name }, end }: Node, from: string, isWrapped: boolean, isImport: boolean) {
    this.#calls.push({ from, name, end, isWrapped, isImport });
  }

  /** `helper` replaces `__commonJS`, and `main` is the module object of an entry that has lost its function. */
  finish(top: number, isUnwrapped: boolean): { edits: Edit[]; helper?: string; main?: string } {
    const [{ entry, source }, relatives, wrappers, edits] = [this, this.#relatives, this.#wrappers, this.#edits];
    if (!relatives.isAsked) return { edits };
    const { described, needsRealPaths, keys } = relatives;
    if (keys.has("exports") || keys.has("children"))
      this.unwrapped = [...described].filter(path => this.#isCommonJS(path) && !wrappers.has(path));
    const filenameOf = (path: string) => (needsRealPaths ? path : virtualPath(path, entry));
    const make = (path: string, rest: string) => `new __Module(${JSON.stringify(filenameOf(path))}${rest})`;
    const loadOf = (path: string) => {
      if (path === entry) return this.#hasMain ? (described.add(entry), "__mainModule.exports") : undefined;
      if (wrappers.has(path) && keys.has("children")) described.add(path);
      if (wrappers.has(path)) return `${wrappers.get(path)!.name}(${described.has(path) ? "parent" : ""})`;
      const [init, exports] = [/^var (init_[\w$]+) = /m, /^var (exports_[\w$]+) = \{\};/m].map(
        pattern => pattern.exec(this.#textOf(path))?.[1],
      );
      const converted = `__toCommonJS(${exports})`;
      if (exports && source.includes(converted)) return init ? `(${init}(), ${converted})` : converted;
    };
    let added = keys.has("require") ? relatives.table(filenameOf, loadOf) : "";
    const forwarders = relatives.forwarders(filenameOf);
    added += forwarders;
    if (keys.has("constructor")) added += "__Module.prototype.constructor = Object;\n";
    if (relatives.listsMembers) added += "__showMembers();\n";
    if (relatives.showsMain) added += SHOW_MAIN + "\n";

    // The first file that is imported takes itself for the entry.
    const first = this.#hasMain ? entry : importOrder(entry, this.#contents).find(this.#isCommonJS);
    const selves = new Map<string, string>();
    const selfOf = (path: string) =>
      selves.getOrInsertComputed(path, () => {
        const rest = this.#isCommonJS(path) ? `, ${path === first ? "null" : "void 0"}, true` : "";
        added += `var __thisModule${selves.size} = ${make(path, rest)};\n`;
        return `__thisModule${selves.size}`;
      });
    if (this.#hasMain && described.has(entry) && !wrappers.has(entry)) selfOf(entry);
    for (const [path, { name, params, start, inside, end }] of wrappers) {
      if (!described.has(path) || (path === entry && isUnwrapped)) continue;
      const [exports = "__unused0", module = "__unused1"] = params;
      const parent = path === (first ?? path) ? "parent ?? null" : "parent";
      edits.push([start, inside, `function(${exports}, ${module}, __thisModule) `]);
      // Later stages take any function among the arguments for the file.
      added += `function __moduleOf_${name}(parent) { return ${make(path, `, ${parent}, true`)}; }\n`;
      edits.push([end, end, `, __moduleOf_${name}`]);
    }
    const paths = new Map(wrappers.entries().map(([path, { name }]) => [name, path]));
    const needsParents = keys.has("parent") || keys.has("children") || !first;
    for (const { from, name, end, isWrapped, isImport } of needsParents ? this.#calls : []) {
      const path = paths.get(name)!;
      if (!described.has(path) || (first && !described.has(from))) continue;
      const kinds = new Set(
        this.#contents
          .get(from)
          ?.filter(({ file }) => file === path)
          .map(({ kind }) => kind),
      );
      const isRequired = kinds.has("require-call") ? kinds.size === 1 || !isImport : isWrapped && !kinds.size;
      if (isRequired) edits.push([end - 1, end - 1, isWrapped && described.has(from) ? "__thisModule" : selfOf(from)]);
    }
    const names = new Set(`__Module ${added} ${edits.map(edit => edit[2])}`.match(/\b__\w+/g));
    const constants = {
      RELATIVES: false,
      COMPUTES: false,
      FORWARDS: !!forwarders,
      LENDS: keys.has("require"),
      MAIN: filenameOf(entry),
    };
    edits.push([top, top, loaderFor(names, constants) + added]);
    const isDeclared = (name: string) =>
      loaderDeclarations().has(name) || /^__(loadFor|parentFor|moduleOf_.*)$/.test(name);
    const taken = new Set(source.match(/\b__\w+/g)?.filter(name => names.has(name) && isDeclared(name)));
    const renamed = (text: string) =>
      text.replace(/(?<![\w/])__\w+/g, name => (taken.has(name) ? name + "OfLoader" : name));
    for (const edit of edits) edit[2] = renamed(edit[2]);
    const main = described.has(entry) ? renamed(make(entry, ", null, true")) : undefined;
    return { edits, helper: helperFor(keys.has("children")), main };
  }
}
