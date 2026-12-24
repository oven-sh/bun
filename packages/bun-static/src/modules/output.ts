import { readFileSync } from "node:fs";
import { ownFile } from "../home";
import { lastUpTo, Origins } from "../origins";
import { statementsOf } from "../parse";
import type { Node } from "../scope";
import type { Edit } from "../sloppy";
import type { File } from "./file";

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

/** A text that is put together from edited stretches of files, and knows where they came from. */
export class Output {
  #text = "";
  #stretches: { at: number; origins?: Origins; from: number; to: number }[] = [];
  #edits = new Map<File, Edit[]>();
  #starts = new Map<File, number[]>();
  #helpers = new Set<string>();

  /** Before the first copy from that file. It hides the edits within. */
  edit(file: File, from: number, to: number, text: string) {
    this.#edits.getOrInsert(file, []).push([from, to, text]);
  }
  #append(text: string, origins?: Origins, from = 0, to = 0) {
    if (text) this.#stretches.push({ at: this.#text.length, origins, from, to });
    this.#text += text;
  }
  #noting(text: string) {
    for (const name of text.match(/\b__\w+/g) ?? []) this.#helpers.add(name);
    return text;
  }
  add(text: string) {
    return (this.#append(this.#noting(text)), this);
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
      this.#append(this.#noting(text), file.origins, from, from + 1);
      at = to;
    }
    return (upTo(end), this);
  }

  /** Puts what is needed of the loader in front. */
  finish(constants: Record<string, unknown>) {
    const head = loaderFor(this.#helpers, constants);
    for (const stretch of this.#stretches) stretch.at += head.length;
    return Origins.joined(head + this.#text, this.#stretches);
  }
}
