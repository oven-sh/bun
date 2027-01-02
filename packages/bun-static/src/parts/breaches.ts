// Statements that are sure to throw under the seal. At the top level they fail the build. Anywhere else they may never run, as most polyfills do not.

import { isFunction, type Node } from "../scope";
import { isSealed, unsealed } from "./sealed";

/** As "Array.prototype", from a global variable on. */
const pathOf = (n?: Node): string =>
  n?.type === "Identifier" && !n.v
    ? n.name
    : n?.type === "MemberExpression" && !n.computed
      ? `${pathOf(n.object)}.${n.property.name}`
      : "?";
const keyIn = (n: Node): string | undefined =>
  typeof n.value === "string" ? n.value : /^Symbol\.\w+$/.test(pathOf(n.callee ?? n)) ? "[a symbol]" : undefined;

function changeOf(object: Node, key: string | undefined, isAccessor: boolean) {
  const [, name, isPrototype] = /^(\w+)(\.prototype)?$/.exec(pathOf(object)) ?? [];
  if (!key || key === "__proto__" || !isSealed(name)) return;
  const [code, owner] = [`${pathOf(object)}.${key}`, (globalThis as any)[name]];
  const old = Object.getOwnPropertyDescriptor(Object(isPrototype ? owner.prototype : owner), key);
  if ((old ? old.writable : isPrototype) && (isAccessor || !unsealed.includes(code))) return code;
}
/** The member that a statement gives a function of the program. */
export function breachIn({ type, expression: n }: Node) {
  if (type !== "ExpressionStatement") return;
  if (n.operator === "=" && n.left.type === "MemberExpression" && isFunction(n.right))
    return changeOf(n.left.object, n.left.computed ? keyIn(n.left.property) : n.left.property.name, false);
  if (pathOf(n.callee) !== "Object.defineProperty") return;
  const [object, key, descriptor] = n.arguments;
  for (const p of descriptor?.properties ?? [])
    if (!p.computed && /^(get|set|value)$/.test(p.key?.name) && isFunction(p.value))
      return changeOf(object, keyIn(key), p.key.name !== "value");
}
