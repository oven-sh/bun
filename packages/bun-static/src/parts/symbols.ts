// Guesses which computed keys are always the same symbol, as in `this[kState]`. Such an access gets a site, as one by name does.

import type { Node } from "../scope";

/** A shorter name is likely to mean something else elsewhere. */
const NEW_SYMBOL = /(?<=([\w$]{3,80}) ?[=:] ?(?:\/\* @__PURE__ \*\/ )?)Symbol(?:\.for)?\(/y;
/** The bundler numbers the variables that have one name, as those of each module that requires a symbol. */
const stem = (name: string) => name.replace(/(?<=.{3})\d+$/, "");

/** Of the variables and properties that are given a new symbol. */
export function symbolsIn(source: string) {
  const names = new Set<string>();
  for (let at = 0; (at = source.indexOf("Symbol", at + 1)) > 0;) {
    NEW_SYMBOL.lastIndex = at;
    const name = NEW_SYMBOL.exec(source)?.[1];
    if (name) names.add(stem(name));
  }
  return names;
}

let [ofSource, ofLibrary] = [new Set<string>(), new Set<string>()];
export const findSymbols = (source: string) => void (ofSource = symbolsIn(source));
/** The library's code is the same in all programs, so it goes by those of all its files and no others. */
export const useSymbolsOfLibrary = (names?: string[]) => void (ofLibrary = new Set(names));

/** Of a node that reads, calls or assigns to a property. */
export function hasSymbolKey(n: Node | undefined, isSystem: boolean) {
  const { computed, property: key } = n?.callee ?? n?.left ?? n?.argument ?? n ?? {};
  if (!computed || !key) return false;
  // A variable, or a member of one such as a module.
  const [{ v }, { name }] = key.object && !key.computed ? [key.object, key.property] : [key, key];
  const isLasting = !!v && v.kind !== "param" && v.kind !== "this" && (!v.fn.parent || (v.captured && !v.reassigned));
  return isLasting && !!name && (isSystem ? ofLibrary : ofSource).has(stem(name));
}
