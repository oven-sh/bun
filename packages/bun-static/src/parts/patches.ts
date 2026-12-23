// What a sealed program seems to do to built-ins at run time, besides the plain assignments of outline.ts. The build evaluates no declaration that looks there.

import { isSealed } from "./sealed";

const CLASSES =
  "Array|String|Number|Boolean|Object|Function|Date|RegExp|Map|Set|Promise|Error|Symbol|Math|JSON|Uint8Array";
/** An assignment to a member, or a call with the object and then a name or a literal. */
const CHANGE = String.raw`(?:\.([\w$]+) ?(?:\?\?|\|\|)?=[^=]|\["([\w$]+)"\] ?=[^=]|, ?"([\w$]+)",|, ?\{([^]{0,400}?)\}\))`;
const GLOBAL_OBJECT = "globalThis|global|self";

/**
 * A global variable is "name", a member of one "name.key", and a member of a prototype ".key".
 * Guesses about other names for the global object would leave too much of a large program.
 */
export function patchesIn(source: string, guesses: boolean) {
  const found = new Set<string>();
  const keysIn = ([a, b, c, literal]: string[]) =>
    literal === undefined ? [a ?? b ?? c] : (literal.match(/(?<=(?:^|,)\s*)[\w$]+/g) ?? []);
  for (const [, name, isPrototype, ...rest] of source.matchAll(
    RegExp(`\\b(${CLASSES})(\\.prototype)?${CHANGE}`, "g"),
  )) {
    const C = (globalThis as any)[name];
    for (const key of keysIn(rest)) {
      // A polyfill finds a standard member and leaves it. Replacing it throws.
      if (key in Object(isPrototype ? C.prototype : C)) continue;
      if (!isPrototype) isSealed(name, key) || found.add(`${name}.${key}`);
      else if (key !== "constructor") found.add("." + key).add(key === "toJSON" ? "JSON.stringify" : "." + key);
    }
  }
  const aliases = new Set([GLOBAL_OBJECT]);
  if (guesses) {
    for (const [, name] of source.matchAll(RegExp(`\\b(\\w+) = (?:typeof )?(?:${GLOBAL_OBJECT})\\b(?![.[])`, "g")))
      aliases.add(name);
    if (RegExp(`\\}\\)?\\((typeof )?(${GLOBAL_OBJECT})\\b(?![.[])`).test(source))
      for (const [, name] of source.matchAll(/^\s*\((?:function\s*)?\((\w+)/gm)) aliases.add(name);
  }
  for (const [, ...rest] of source.matchAll(RegExp(`(?<![\\w$.])(?:${[...aliases].join("|")})${CHANGE}`, "g")))
    for (const key of keysIn(rest)) if (key in globalThis ? guesses && /^[a-z]/.test(key) : true) found.add(key);
  return found;
}
