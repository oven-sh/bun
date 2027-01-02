// The functions that `Function` makes during the build. Each is added to the source, and the initialization runs again.

import { parse } from "./parse";
import { children, isFunction, type Node, type Scope } from "./scope";
import { applyEdits, makeSloppy, resolveAlone, type Edit } from "./sloppy";

const MAX_TOTAL = 300_000;
export const makerOf = (text: string) => `__made${Bun.hash(text)}`;

/** In place of the realm's `Function`. `replace` gets the text of each result. */
export const WATCH_FUNCTION = `replace => {
  const original = Function, { prototype } = original, { toString } = prototype;
  const watched = function (_) {
    "use strict";
    const target = new.target === watched ? original : new.target ?? original;
    const made = Reflect.construct(original, arguments, target);
    return (target === original && replace(toString.call(made))) || made;
  };
  globalThis.Function = prototype.constructor = Object.defineProperty(watched, "prototype", { writable: false, value: prototype });
  Object.defineProperty(watched, "name", { value: "Function" });
  for (const f of [async () => {}, function* () {}, async function* () {}]) Object.setPrototypeOf(f.constructor, watched);
}`;

function declarationOf(text: string, top: Scope) {
  let source = `\nfunction ${makerOf(text)}() { return (function () { "use sloppy"; return ${text}; })(); }`;
  const spaces: Edit[] = [];
  const fits = (n: Node): boolean => {
    if (n.type === "WithStatement") spaces.push([n.body.start, n.body.start, " "]);
    // These would mean something else in the bundle, or need the bundler.
    if (
      n.isUse &&
      (n.name === "anonymous" || (!n.v && (top.vars.has(n.name) || /^(eval$|require$|__|\$)/.test(n.name))))
    )
      return false;
    if (
      n.type === "ImportExpression" ||
      (n.type === "FunctionDeclaration" && n.parent.parent && !isFunction(n.parent.parent))
    )
      return false;
    return children(n).every(fits);
  };
  try {
    if (!fits(resolveAlone(parse(source)))) return "";
  } catch (error) {
    if (error instanceof SyntaxError) return "";
    throw error;
  }
  source = applyEdits(source, spaces);
  return applyEdits(source, makeSloppy(resolveAlone(parse(source))));
}
export function declarationsOf(texts: Set<string>, top: Scope) {
  const wanted = [...texts].filter(text => !/\{\s*return this;?\s*\}$/.test(text));
  return wanted.join().length > MAX_TOTAL ? "" : wanted.map(text => declarationOf(text, top)).join("");
}
