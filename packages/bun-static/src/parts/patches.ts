// What a sealed program seems to do to built-ins at run time, besides the plain assignments of outline.ts. The build evaluates no declaration that looks there.

import { isSealed } from "./sealed";

const CLASSES =
  "Array|String|Number|Boolean|Object|Function|Date|RegExp|Map|Set|Promise|Error|Symbol|Math|JSON|Uint8Array";
/** An assignment to a member, or a call with the object and then a name or a literal. */
const CHANGE = String.raw`(?:\.([\w$]+) ?(?:\?\?|\|\|)?=[^=]|\["([\w$]+)"\] ?=[^=]|, ?"([\w$]+)",|, ?\{([^]{0,400}?)\}\))`;
const GLOBAL_OBJECT = "globalThis|global|self";
/** How far from where it gets its value another name for the global object is followed, unless that is at the top level. */
const REACH = 2 ** 16;

/** Of a match that ends in CHANGE. */
function keysIn(match: RegExpExecArray) {
  const [a, b, c, literal] = match.slice(-4);
  if (a ?? b) return [a ?? b];
  // Only a first argument is changed, and not that of Object.create.
  if (!/(?<!create)\(([\w$]+\.)?$/.test(match.input.substring(match.index - 40, match.index))) return [];
  if (c) return [c];
  let outer = literal;
  while (outer !== (outer = outer.replace(/\{[^{}]*\}|\([^()]*\)/g, "")));
  return outer.match(/(?<=(?:^|,)\s*)[\w$]+/g) ?? [];
}

/** The variables and first parameters that get the global object, with the text that has them by its indentation. */
function* aliasesIn(source: string): Generator<[name: string, text: string]> {
  const ofTopLevel = new Set([GLOBAL_OBJECT]);
  for (const { index } of source.matchAll(RegExp(`(?:${GLOBAL_OBJECT})\\b(?![.[])`, "g"))) {
    const line = source
      .substring(index - 200, index)
      .split("\n")
      .at(-1)!;
    const [, depth, name] = /^( *)(?:.*?([\w$]+) = (?:typeof )?$)?/.exec(line)!;
    if (name && !depth && name.length > 2) ofTopLevel.add(RegExp.escape(name));
    else if (name) {
      const end = RegExp(depth ? `^(?!${depth}|$)` : "$(?![^])", "m");
      yield [RegExp.escape(name), source.slice(index, index + REACH).split(end, 1)[0]];
    } else if (/^ *\}\)?\((typeof )?$/.test(line)) {
      const before = source.substring(index - REACH, index - line.length);
      const start = [...before.matchAll(RegExp(`^${depth}\\S.*`, "gm"))].at(-1);
      const parameter = start && /\(([\w$]+)[^()]*\)(?: =>)? \{$/.exec(start[0].slice(-200))?.[1];
      if (parameter) yield [RegExp.escape(parameter), before.slice(start.index)];
    }
  }
  yield [[...ofTopLevel].join("|"), source];
}

/** A global variable is "name", a member of one "name.key", and a member of a prototype ".key". */
export function patchesIn(source: string) {
  const found = new Set<string>();
  for (const match of source.matchAll(RegExp(`\\b(${CLASSES})(\\.prototype)?${CHANGE}`, "g"))) {
    const [, name, isPrototype] = match;
    const C = (globalThis as any)[name];
    for (const key of keysIn(match)) {
      // A polyfill finds a standard member and leaves it. Replacing it throws.
      if (key in Object(isPrototype ? C.prototype : C)) continue;
      if (!isPrototype) isSealed(name, key) || found.add(`${name}.${key}`);
      else if (key !== "constructor") found.add("." + key).add(key === "toJSON" ? "JSON.stringify" : "." + key);
    }
  }
  for (const [names, text] of aliasesIn(source))
    for (const match of text.matchAll(RegExp(`(?:${names})${CHANGE}`, "g")))
      for (const key of /[\w$.]/.test(text[match.index - 1] ?? "") ? [] : keysIn(match))
        if (!(key in globalThis) || /^(?!(globalThis|global|self|undefined)$)[a-z]/.test(key)) found.add(key);
  return found;
}
