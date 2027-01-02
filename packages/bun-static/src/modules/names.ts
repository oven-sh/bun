// The edits of a bundle know its helpers by name, and add names of their own. The program may have taken any of those.

import type { Origins } from "../origins";
import { parse } from "../parse";
import { children, type Node } from "../scope";
import { findInCode } from "../skim";
import { applyEdits, resolveAlone, type Edit } from "../sloppy";
import { ToolFailure } from "../tools";

/** The bundler prints only ASCII. */
export const NAME = /(?:[\w$]|\\u\{\w+\})+/g;
/** The comment that names the first file follows them. It is a block if the name is not ASCII. */
export const helpersOf = (source: string) => source.slice(0, Math.max(source.search(/\n\/[/*] (?!@bun\s)/), 0));
/** Those that had to give way to a global of the program, or to a variable near an `eval` or a `with`. Each has its usual name first. */
export const renamedHelpers = (source: string) =>
  Array.from(helpersOf(source).matchAll(/^(?:var|function) ((__[A-Za-z_]+)\d+)\b/gm), found => [found[2], found[1]]);

export const spells = (source: string, name: string) =>
  source.includes(name) && RegExp(`(?<![\\w$])${RegExp.escape(name)}(?![\\w$])`).test(source);
export function unusedName(stem: string, source: string) {
  let name = stem;
  for (let n = 2; spells(source, name); n++) name = stem + n;
  return name;
}

/** In the text of an `eval`, a name may follow an escape. */
const NAME_OR_ESCAPE = RegExp(String.raw`\\(?:x\w\w|u\w{4}|[^u])|${NAME.source}`, "g");
const IN_PATH = /(?<=\/[\w.@-]*|^\/\/ [^{\n]*)|[\w.-]*\.[cm]?[jt]sx?"/my;
/**
 * Gives each name of a pair the place of the other, so a second exchange undoes the first.
 * What an edit between the two writes under one name ends up with the other, and the program keeps its own, also in keys and strings.
 */
export class Exchange {
  #others = new Map<string, string>();
  constructor(pairs: Iterable<string[]>) {
    for (const [a, b] of pairs)
      // With a name in two pairs, two variables would become one.
      if (this.#others.getOrInsert(a, b) !== b || this.#others.getOrInsert(b, a) !== a)
        throw new ToolFailure(`cannot exchange the names ${a} and ${b}`);
  }
  editsOf(text: string) {
    const edits: Edit[] = [];
    for (const { 0: name, index } of this.#others.size ? text.matchAll(NAME_OR_ESCAPE) : [])
      if (this.#others.has(name) && !Object.assign(IN_PATH, { lastIndex: index }).test(text))
        edits.push([index, index + name.length, this.#others.get(name)!]);
    return edits;
  }
  in = (text: string) => applyEdits(text, this.editsOf(text));
  inTextOf = (origins: Origins) => origins.afterEdits(this.in(origins.text), this.editsOf(origins.text));
  around = (text: string, edit: (text: string) => string) => this.in(edit(this.in(text)));
}

const namesIn = (source: string, pattern: RegExp) => [...new Set(findInCode(source, pattern).map(([name]) => name))];
/** For an edit that adds those names. */
export const apartFrom = (source: string, added: RegExp) =>
  new Exchange(namesIn(source, added).map(name => [name, unusedName(name, source)]));

/** What a file gets before it is bundled, if it hides what it loads or reads. */
export const OF_REVEALER =
  /__(?<![\w$]__)(?:(?:require|import|resolve|worker)Own|keyOf|importAt|requireValue|or(?:URL|Embedded)|(?:with|taken|created)Require|evaluatedPaths)(?![\w$])/g;
const ADDED =
  /__(?<![\w$]__)(?:aboveExports|thisModule\d*|entry[01]|unused[01]|exported|importedDatabase\d+)(?![\w$])/g;
/** With a number, one could become another. */
const spareNames = (source: string) =>
  namesIn(source, ADDED).map(name => [name, unusedName(name + "OfLoader", source)]);
const ESCAPED = /(?<![\w$])(?:require|init|exports|import)_[\w$]*\\u\{\w+\}(?:[\w$]|\\u\{\w+\})*/g;
/** That is faster to look for. */
const MAY_BE_ESCAPED = /\\u\{(?<=_[\w$]*\\u\{)/;
/** The helpers get their usual names, those that the edits add are free, and those that stand for files have no escapes. */
export const usualNames = (bundle: string) =>
  new Exchange([
    ...renamedHelpers(bundle),
    ...spareNames(bundle),
    ...(MAY_BE_ESCAPED.test(bundle) ? namesIn(bundle, ESCAPED) : []).map(name => [
      name,
      unusedName(name.replace(/\W/g, "$"), bundle),
    ]),
  ]);
export const withUsualNames = (bundle: string) => usualNames(bundle).in(bundle);
/** For a file that did not need the bundler. */
export const freeNames = (source: string) => new Exchange(spareNames(source));
/** The variables of a helper get numbers for the same reasons as the helper does. */
export const usualVariables = (helper: string) =>
  new Exchange(Array.from(helper.matchAll(/\b([a-z][A-Za-z]*)\d+\b/g), ([name, usual]) => [usual, name]));

const usesIn = (n: Node): Node[] => (n.isUse && n.name ? [n] : children(n).flatMap(usesIn));
/** For statements that are added to a source with those variables at its top level, and mean the globals. */
export function withGlobals(added: string, source: string, variables: Set<string>) {
  const isAlias = (name: string) =>
    RegExp(
      String.raw`\b${name}((,.*)?( from | = (__toESM\()?__require\()"(node:)?${name.toLowerCase()}"| = globalThis\.${name}\b)`,
    ).test(source);
  const hidden = [...variables.intersection(new Set(added.match(NAME)))].filter(
    name => name in globalThis && !isAlias(name),
  );
  const uses = hidden.length ? usesIn(resolveAlone(parse(added))).filter(n => !n.v && hidden.includes(n.name)) : [];
  return applyEdits(
    added,
    uses.map(({ start }) => [start, start, "globalThis."]),
  );
}
