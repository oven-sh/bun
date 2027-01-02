import { readFileSync } from "node:fs";
import { ownFile } from "../home";
import { lastUpTo, Origins } from "../origins";
import { statementsOf } from "../parse";
import type { Node } from "../scope";
import { testForCode } from "../skim";
import { applyEdits, type Edit } from "../sloppy";
import type { File } from "./file";
import { unusedName } from "./names";

let declarations: Map<string, string> | undefined;
/** Those of runtime/loader.js. */
export function loaderDeclarations() {
  if (declarations) return declarations;
  const text = readFileSync(ownFile("../runtime/loader.js"), "utf8");
  return (declarations = new Map(
    statementsOf(text).map(s => [(s.id ?? s.declarations[0].id).name, text.slice(s.start, s.end)]),
  ));
}
/** Those that the names lead to. */
export function loaderFor(names: Set<string>, constants: Record<string, unknown>) {
  const define = Object.fromEntries(Object.entries(constants).map(([name, value]) => [name, JSON.stringify(value)]));
  const transpiler = new Bun.Transpiler({ loader: "js", target: "bun", define });
  const [all, needed] = [loaderDeclarations(), new Map<string, string>()];
  for (const name of names) {
    if (!all.has(name)) continue;
    needed.set(name, transpiler.transformSync(all.get(name)!));
    for (const other of needed.get(name)!.match(/\b__\w+/g) ?? []) names.add(other);
  }
  return Array.from(all.keys(), name => needed.get(name)).join("");
}

/** The linker declares these itself. */
const OF_LINKER = /^__(thisModule|loadFor|parentFor|value|loading|isGone)$/;
/** Neither a member nor a key. */
const VARIABLE = /(?<![\w$#]|[^.]\.|\b[gs]et )__\w+(?![\w$:])/g;

/** A text that is put together from edited stretches of files, and knows where they came from. */
export class Output {
  #text = "";
  #stretches: { at: number; origins?: Origins; from: number; to: number }[] = [];
  #edits = new Map<File, Edit[]>();
  #starts = new Map<File, number[]>();
  #helpers = new Set<string>();
  /** Those that would hide a global of the program, or that one of its variables would hide. */
  #taken = new Set<string>();
  /** Where each text that may have one starts and ends. */
  #added: [start: number, end: number][] = [];
  /** The other name of each variable that has given way, once the text is finished. */
  readonly renamed = new Map<string, string>();

  /** Before the first copy from that file. It hides the edits within. */
  edit(file: File, from: number, to: number, text: string) {
    this.#edits.getOrInsert(file, []).push([from, to, text]);
  }
  #append(text: string, origins?: Origins, from = 0, to = 0) {
    if (text) this.#stretches.push({ at: this.#text.length, origins, from, to });
    this.#text += text;
  }
  #noting(text: string, file?: File) {
    const names = text.match(/\b__\w+/g) ?? [];
    for (const name of names) {
      this.#helpers.add(name);
      if (file?.innerNames.has(name) || (file?.format === "cjs" && file.variables.has(name))) this.#taken.add(name);
    }
    if (names.length) this.#added.push([this.#text.length, this.#text.length + text.length]);
    return text;
  }
  /** It sees the variables of that file. */
  add(text: string, file?: File) {
    return (this.#append(this.#noting(text, file)), this);
  }
  /** Its names are the program's. */
  addOwn(text: string) {
    this.#append(text);
  }
  copy(file: File, { start: at, end }: Node) {
    const edits = this.#edits.get(file) ?? [];
    const starts = this.#starts.getOrInsertComputed(file, () =>
      edits.sort((a, b) => a[0] - b[0] || +(a[0] < a[1]) - +(b[0] < b[1]) || b[1] - a[1]).map(([from]) => from),
    );
    const upTo = (to: number) => this.#append(file.text.slice(at, to), file.origins, at, to);
    for (const [from, to, text] of edits.slice(lastUpTo(starts, at - 1) + 1, lastUpTo(starts, end) + 1)) {
      if (from < at || to > end) continue;
      upTo(from);
      this.#append(this.#noting(text, file), file.origins, from, from + 1);
      at = to;
    }
    return (upTo(end), this);
  }

  /** Puts what is needed of the loader in front. */
  finish(constants: Record<string, unknown>) {
    const head = loaderFor(this.#helpers, constants);
    for (const stretch of this.#stretches) stretch.at += head.length;
    const origins = Origins.joined(head + this.#text, this.#stretches);
    const edits = this.#renamings(origins.text, head.length);
    return origins.afterEdits(applyEdits(origins.text, edits), edits);
  }
  /** The loader's variables give way to the names that the program has taken. */
  #renamings(text: string, shift: number) {
    for (const file of this.#starts.keys()) for (const name of file.freeNames) this.#taken.add(name);
    const [names, edits] = [this.renamed, [] as Edit[]];
    for (const name of this.#helpers.intersection(this.#taken))
      if (loaderDeclarations().has(name) || OF_LINKER.test(name)) names.set(name, unusedName(name, text));
    if (!names.size) return edits;
    const isCode = testForCode(text);
    for (const [start, end] of [[-shift, 0], ...this.#added])
      for (const { 0: name, index } of text.slice(shift + start, shift + end).matchAll(VARIABLE)) {
        const at = shift + start + index;
        if (names.has(name) && isCode(at)) edits.push([at, at + name.length, names.get(name)!]);
      }
    return edits;
  }
}
