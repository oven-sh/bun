// Polyfills and spies find a built-in by its name, off a global object that inference only knows to be dynamic.
// This guesses from the syntax which ones an expression may be. A wrong guess only costs a constant.

import type { Node, Var } from "../scope";
import type { Key, Snapshot } from "../snapshot";

const NAMES =
  /^(Object|Function|(\w+\d(Clamped)?)?Array|String|Number|Boolean|Symbol|BigInt|(Weak)?(Map|Set)|RegExp|Date|Promise|Error|Iterator|Math|JSON|Reflect)$/;
const nameOf = (n?: Node): string | undefined => (n?.computed ? n.property?.value : n?.property?.name);
const isComputed = (n: Node) => n.computed && n.property.type !== "Literal";
/** Whether it is read as the global object would be. */
const isUsedAsGlobal = (n: Node, read = n.parent) =>
  read?.object === n && (isComputed(read) ? nameOf(read.parent) === "prototype" : NAMES.test(nameOf(read)!));

export class Roads {
  #variables = new Map<Var, Set<any>>();
  #quoted?: Set<string>;
  #offered?: Set<Key>;
  #named?: unknown[];
  constructor(private snapshot: Snapshot) {}

  /** The words of the strings that may be names, paths or lists of those. */
  get #words() {
    return (this.#quoted ??= new Set(this.snapshot.source.match(/"[\w$.,# ]+"/g)?.flatMap(s => s.split(/[^\w$]/))));
  }
  /** Whether a computed key may be this one, since a string or an object literal has it. */
  offers(key: Key) {
    return (this.#offered ??= this.#words.union(
      new Set(this.snapshot.source.match(/\b[\w$]+(?=: |\([^()]*\) \{)/g)),
    )).has(key);
  }
  #isNamed = (name?: string) => NAMES.test(name!) && Object.hasOwn(this.snapshot.realm, name!);
  #global = (name: string) => Object.getOwnPropertyDescriptor(this.snapshot.realm, name)!.value ?? [];

  builtinsOf(n?: Node): any[] {
    const { realm } = this.snapshot;
    switch (n?.type) {
      case "Identifier":
        if (n.v) return [...this.#held(n.v)];
        return /^(global(This)?|self)$/.test(n.name) ? [realm] : [n.name].filter(this.#isNamed).flatMap(this.#global);
      case "LogicalExpression":
      case "ConditionalExpression":
        return [n.left ?? n.consequent, n.right ?? n.alternate].flatMap(part => this.builtinsOf(part));
      case "AssignmentExpression":
      case "ChainExpression":
        return this.builtinsOf(n.right ?? n.expression);
      case "MemberExpression": {
        const name = nameOf(n);
        if (name === "global") return [realm];
        return this.builtinsOf(n.object).flatMap(o => {
          if (o !== realm) return o.prototype && (name === "prototype" || isComputed(n)) ? [o.prototype] : [];
          if (isComputed(n)) return (this.#named ??= [...this.#words].filter(this.#isNamed).flatMap(this.#global));
          return this.#isNamed(name) ? this.#global(name!) : [];
        });
      }
    }
    return [];
  }
  #held(v: Var) {
    if (this.#variables.has(v)) return this.#variables.get(v)!;
    const found = this.#variables.getOrInsert(v, new Set());
    const sources = v.refs.flatMap(({ node }) => (node.parent?.left === node && node.written ? node.parent.right : []));
    if (v.initializer) sources.push(v.initializer);
    const isLiteral = sources.some(n => /^(Object|Array|Function|Class|New)Expression$/.test(n.type));
    if (
      !isLiteral &&
      !v.value &&
      v.refs.some(({ node }) => isUsedAsGlobal(node) && node.parent.parent.operator !== "=")
    )
      found.add(this.snapshot.realm);
    for (let size = -1; size !== (size = found.size);)
      for (const n of sources) for (const o of this.builtinsOf(n)) found.add(o);
    return found;
  }
}
