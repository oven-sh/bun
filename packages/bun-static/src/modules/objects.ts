// Gives a bundle the module objects that relatives.ts asks for.

import { relative } from "node:path";
import { contentsOf, type Contents } from "../computed";
import { virtualPath } from "../loader";
import { mentions, statementsOf } from "../parse";
import { boundNames, children, type Node, type Var } from "../scope";
import { resolveAlone, type Edit } from "../sloppy";
import { READS_REQUIRERS } from "./missing";
import { unusedName } from "./names";
import { importOrder } from "./order";
import { loaderDeclarations, loaderFor } from "./output";
import { evaluatesModule, isTested, MAX_WRITTEN, Relatives, SHOW_MAIN, SOURCES } from "./relatives";
import { sectionsOf, type Section } from "./sections";

/** A `require` in a function runs often, so this remembers where it has found the child. */
const ADOPT = `var list = parent?.children;
  if (list && list[at] !== mod && (at = list.indexOf(mod)) < 0) at = list.push(mod) - 1;
  `;
/** Only a file that is described has a `make`, or is given a parent. */
const helperFor = (hasChildren: boolean) => `(cb, make, mod${hasChildren ? ", at = 0" : ""}) => (parent) => {
  if (!mod) try { cb((mod = make ? make(parent) : { exports: {} }).exports, mod, mod); } catch (error) { mod = undefined; throw error; }
  ${hasChildren ? ADOPT : ""}return mod.exports;
}`;
const DECLARES_PROCESS = /^(var|let|const|class|(async )?function\*?) ([\w$]+, )*process(?![\w$])(?! = __require\()/m;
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
  /** A file has one more for each query. */
  #wrappers: { path: string; name: string; params: string[]; start: number; inside: number; end: number }[] = [];
  #calls: { from: string; name: string; end: number; isWrapped: boolean; isImport: boolean }[] = [];
  #hasMain: boolean;
  #hidesProcess?: boolean;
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
          list.map(({ name, file, kind }) => ({ name, file, isRequired: this.#kindIn(path, kind) === "require-call" })),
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
  /** The bundler makes an import of a `require` of some packages. */
  #kindIn = (path: string, kind: string) =>
    kind === "import-statement" && this.#isCommonJS(path) ? "require-call" : kind;
  #textOf = (path: string) => {
    this.#sections ??= Map.groupBy(sectionsOf(this.source, this.metafile), section => section.path);
    return (this.#sections.get(path) ?? []).map(({ start, end }) => this.source.slice(start, end)).join("");
  };

  /**
   * Few statements are worth resolving. This tells whether one needs the whole file, or which pieces of it are enough.
   * `piece` is the outermost statement around the node that is not large.
   */
  #needsAll(path: string, n: Node, p: Node, pieces: Set<Node>, module?: string, piece?: Node): boolean {
    if (!this.#matters(n) || (p.operator === "typeof" && n.name)) return false;
    if (!p.computed && !p.shorthand && n === (p.property ?? p.key)) return false;
    if (module && n.name === module) return !isTested(n, p);
    if (module && n.object?.name === module && this.#relatives.glance(path, n, p)) return false;
    if (evaluatesModule(n, this.source)) return true;
    if (p.type === "BlockStatement" && n.end - n.start < MAX_WRITTEN) piece ??= n;
    const asks = isLoader(n)
      ? this.#hasMain && p.callee !== n && p.object !== n && !isTested(n, p)
      : this.#relatives.namesMain(n, p, path) || n.key?.name === "mainModule";
    if (asks && !piece) return true;
    if (asks) pieces.add(piece);
    if (declares(n, module)) module = undefined;
    const count = pieces.size;
    if (children(n).some(child => this.#needsAll(path, child, n, pieces, module, piece))) return true;
    return !piece && pieces.size > count && declares(n, "process");
  }
  #resolve({ start }: Node) {
    const parsed = statementsOf(this.source, start).next().value;
    return resolveAlone(parsed.declaration ?? parsed);
  }
  #follow(path: string, copy: Node, module?: Var) {
    const kindOf = (n: Node) => {
      if (n.isUse && module && n.v === module) return "module";
      return isLoader(n) && (n.callee || (n.isUse && !n.v)) ? "require" : undefined;
    };
    const isShared = (v: Var) => v.scope === copy.parent.scope;
    const hidesProcess = () => (this.#hidesProcess ??= DECLARES_PROCESS.test(this.source));
    for (const edit of this.#relatives.follow(path, this.source, [copy], this.#matters, kindOf, isShared, hidesProcess))
      this.#edits.push(edit);
  }
  /** A statement of the top level, and the function of a CommonJS file if it declares one. */
  add(s: Node, path: string, wrapper?: Node) {
    if (wrapper) {
      const [{ start, end, body }, params] = [wrapper, wrapper.params.map((param: Node) => param.name)];
      this.#wrappers.push({ path, name: s.declarations[0].id.name, params, start, inside: body.start, end });
    }
    if (!this.#matters(s)) return;
    if (!path.includes("/node_modules/")) this.#relatives.noteStrings(path, this.source.slice(s.start, s.end));
    const [pieces, statements]: [Set<Node>, Node[]] = [new Set(), wrapper ? wrapper.body.body : [s]];
    if (!statements.some(n => this.#needsAll(path, n, wrapper?.body ?? s, pieces, wrapper?.params[1]?.name))) {
      if (!pieces.size) return;
      let copies: Node[] | undefined;
      // Alone, one with `yield` or `break` is no program.
      try {
        if (s.end - s.start > MAX_WRITTEN && !declares(wrapper?.body ?? s, "process"))
          copies = Array.from(pieces, piece => this.#resolve(piece));
      } catch {}
      if (copies) return copies.forEach(copy => this.#follow(path, copy));
    }
    const copy = this.#resolve(s);
    this.#follow(path, copy, wrapper && copy.declarations[0].init.arguments[0].params[1]?.v);
  }
  /** A call of the function of a CommonJS file. */
  addCall({ callee: { name }, end }: Node, from: string, isWrapped: boolean, isImport: boolean) {
    this.#calls.push({ from, name, end, isWrapped, isImport });
  }

  /** `helper` replaces `__commonJS`, and `main` is the module object of an entry that has lost its function. */
  finish(top: number, isUnwrapped: boolean): { edits: Edit[]; helper?: string; main?: string } {
    const [{ entry, source }, relatives, edits] = [this, this.#relatives, this.#edits];
    if (!relatives.isAsked) return { edits };
    const wrappers = new Map(this.#wrappers.toReversed().map(wrapper => [wrapper.path, wrapper]));
    let converted: Set<string>;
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
      const call = `__toCommonJS(${exports})`;
      converted ??= new Set(source.match(/__toCommonJS\([\w$]+\)/g));
      if (converted.has(call)) return init ? `(${init}(), ${call})` : call;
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
    for (const { path, name, params, start, inside, end } of this.#wrappers) {
      if (!described.has(path) || (path === entry && isUnwrapped)) continue;
      const [exports = "__unused0", module = "__unused1"] = params;
      const parent = path === (first ?? path) ? "parent ?? null" : "parent";
      edits.push([start, inside, `function(${exports}, ${module}, __thisModule) `]);
      // Later stages take any function among the arguments for the file.
      added += `function __moduleOf_${name}(parent) { return ${make(path, `, ${parent}, true`)}; }\n`;
      edits.push([end, end, `, __moduleOf_${name}`]);
    }
    const paths = new Map(this.#wrappers.map(({ path, name }) => [name, path]));
    const needsParents = keys.has("parent") || keys.has("children") || !first;
    for (const { from, name, end, isWrapped, isImport } of needsParents ? this.#calls : []) {
      const path = paths.get(name)!;
      if (!described.has(path) || (first && !described.has(from))) continue;
      const kinds = new Set(
        this.#contents
          .get(from)
          ?.filter(({ file }) => file === path)
          .map(({ kind }) => this.#kindIn(from, kind)),
      );
      const imports = isImport && (kinds.has("import-statement") || source.endsWith(`=> __toESM(${name}()`, end));
      const isRequired = kinds.has("require-call") ? kinds.size === 1 || !imports : isWrapped && !kinds.size;
      if (isRequired) edits.push([end - 1, end - 1, isWrapped && described.has(from) ? "__thisModule" : selfOf(from)]);
    }
    const names = new Set(`__Module ${added} ${edits.map(edit => edit[2])}`.match(/\b__\w+/g));
    const constants = {
      RELATIVES: false,
      COMPUTES: false,
      FORWARDS: !!forwarders,
      LENDS: keys.has("require"),
      MAIN: filenameOf(entry),
      READS_REQUIRERS: READS_REQUIRERS.test(source),
    };
    edits.push([top, top, loaderFor(names, constants) + added]);
    const isDeclared = (name: string) =>
      loaderDeclarations().has(name) || /^__(loadFor|parentFor|moduleOf_.*)$/.test(name);
    const taken = new Set(source.match(/\b__\w+/g)?.filter(name => names.has(name) && isDeclared(name)));
    const others = new Map(taken.values().map(name => [name, unusedName(name + "OfLoader", source)]));
    const renamed = (text: string) => text.replace(/(?<![\w/])__\w+/g, name => others.get(name) ?? name);
    for (const edit of edits) edit[2] = renamed(edit[2]);
    const main = described.has(entry) ? renamed(make(entry, ", null, true")) : undefined;
    return { edits, helper: helperFor(keys.has("children")), main };
  }
}
