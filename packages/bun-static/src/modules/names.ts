// The edits of a bundle know its helpers by name, and add names of their own. The program may have taken any of those.

import { applyEdits, type Edit } from "../sloppy";

/** The bundler prints only ASCII. */
export const NAME = /(?:[\w$]|\\u\{\w+\})+/g;
/** The comment that names the first file follows them. It is a block if the name is not ASCII. */
export const helpersOf = (source: string) => source.slice(0, Math.max(source.search(/\n\/[/*] (?!@bun\s)/), 0));

const IN_PATH = /(?<=\/[\w.@-]*|^\/[/*] [\w.@-]*)|[\w.-]*\.[cm]?[jt]sx?"/my;
/**
 * Gives each name of a pair the place of the other, so a second exchange undoes the first.
 * What an edit between the two writes under one name ends up with the other, and the program keeps its own, also in keys and strings.
 */
export class Exchange {
  #others = new Map<string, string>();
  constructor(pairs: string[][]) {
    for (const [a, b] of pairs) this.#others.set(a, b).set(b, a);
  }
  editsOf(text: string) {
    const edits: Edit[] = [];
    for (const { 0: name, index } of this.#others.size ? text.matchAll(NAME) : [])
      if (this.#others.has(name) && !Object.assign(IN_PATH, { lastIndex: index }).test(text))
        edits.push([index, index + name.length, this.#others.get(name)!]);
    return edits;
  }
  in = (text: string) => applyEdits(text, this.editsOf(text));
  around = (text: string, edit: (text: string) => string) => this.in(edit(this.in(text)));
}

/** The variables of a helper get numbers for the same reasons as the helper does. */
export const usualVariables = (helper: string) =>
  new Exchange(Array.from(helper.matchAll(/\b([a-z][A-Za-z]*)\d+\b/g), ([name, usual]) => [usual, name]));
