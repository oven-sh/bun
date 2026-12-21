// The messages of errors, as JavaScriptCore words them.

import { isTailCall } from "./places";
import type { Fn, Node } from "./scope";
import { packSource } from "./source";

/** What stands for the offending value at the start of a message. */
export const OFFENDER = "\0";
/** The last character of a message may say how static_tier/wording.h is to quote the source. */
export const [QUOTES_ACCESS, QUOTES_CALLEE, QUOTES_CALLER, QUOTES_CALLBACK, QUOTES_IN] = "\x01\x02\x03\x04\x05";
export const QUOTES_NOTHING = "\x09";
const [PLAIN, CALL, TAIL_CALL, NEW, SPREAD, KEY, UPDATE, IMPLIED_SUPER] = Array(8).keys();

/** By site: the pattern or the spread that an instruction is for. */
export const finerNodes = new Map<number, Node>();
export const quotedNode = (i: { site: number; node: Node }) => finerNodes.get(i.site) ?? i.node;
/** What is left of `new` belongs to it. */
function startWithNew(n: Node) {
  for (let p; (p = n.parent) && (p.object === n || p.tag === n || (p.type === "NewExpression" && p.callee === n));)
    n = p;
  return n.start;
}
/** The part of the source that a message quotes, and what it is. */
export function quoteOf(n?: Node): [from: number, to: number, site: number] {
  switch (n?.type) {
    case "CallExpression":
      if (n.callee.type === "Super" && n.callee.end - n.callee.start !== "super".length)
        return [n.start, n.start, IMPLIED_SUPER];
      return [n.start, n.end, n.callee.type === "Super" ? NEW : isTailCall(n) ? TAIL_CALL : CALL];
    case "NewExpression":
    case "MemberExpression":
    case "TaggedTemplateExpression":
      return [startWithNew(n), n.end, n.callee ? NEW : PLAIN];
    case "AssignmentExpression":
    case "UpdateExpression": {
      const target = n.operator === "=" ? n : (n.left ?? n.argument);
      return [target.start, target.end, target.computed && target.property.type !== "Literal" ? UPDATE : PLAIN];
    }
    case "ForOfStatement":
      return [(n.left.declarations?.[0].id.name ? n.left.declarations[0] : n.left).start, n.right.end, PLAIN];
    case "SpreadElement":
      return [n.start, n.end, SPREAD];
    case "ObjectPattern": {
      const { key, computed } = n.properties[0] ?? {};
      const marks = +(typeof key?.value === "string");
      return key && !computed ? [key.start + marks, key.end - marks, KEY] : [n.start, n.start, KEY];
    }
  }
  const from = n?.start ?? 0;
  return [from, (/Statement|Declaration|Function|Class|Program/.test(n?.type) ? from : n?.end) ?? from, PLAIN];
}
/** Of a `nonnull` or a `callable`. */
export function complaintOf({ op, x, node }: { op: string; x?: string; node: Node }, isBuiltin: boolean) {
  if (x) return x;
  if (op === "nonnull") return `\0 is not an object${isBuiltin ? QUOTES_CALLER : QUOTES_ACCESS}`;
  if (node?.type === "NewExpression") return `\0 is not a constructor${QUOTES_CALLER}`;
  return `\0 is not a function${isBuiltin ? QUOTES_CALLBACK : QUOTES_CALLEE}`;
}

/** The quotes by return address, for code that is not in parts. */
export class QuoteTable {
  #rows: number[][] = [];
  /** In ascending order. The outermost node is the first. */
  add(address: number, nodes: (Node | undefined)[]) {
    for (const n of nodes.reverse())
      if (n && this.#rows[this.#rows.push([address, ...quoteOf(n)]) - 1][3] !== TAIL_CALL) break;
  }
  /** Makes the rows refer to as much of the source as they need, and returns that. */
  #excerpt(source: string) {
    let [text, end] = ["", 0];
    for (const row of this.#rows.toSorted((a, b) => a[1] - b[1])) {
      const [, from, to] = row;
      text += source.slice(Math.max(from, end), (end = Math.max(to, end)));
      row.splice(1, 2, text.length - (end - from), text.length - (end - to));
    }
    return text;
  }
  /** Dynamic functions need the whole source for their text. */
  finish(whole: string, keepsAll: boolean) {
    const source = packSource(keepsAll ? whole : this.#excerpt(whole));
    const words = this.#rows.flatMap(([address, from, to, site]) => [address, from, 8 * (to - from) + site]);
    return { quotes: new Uint8Array(Uint32Array.from(words).buffer), source };
  }
}

export const refusals = new Map<unknown, WeakMap<Function, string | undefined>>();
/** The real built-in is asked how it refuses such a receiver. */
export function refusalOf(native: Function, kind: "nullish" | "object" | Function) {
  return refusals.getOrInsert(kind, new WeakMap()).getOrInsertComputed(native, () => {
    try {
      native.call(typeof kind === "function" ? new (kind as any)() : kind === "object" ? {} : undefined);
    } catch ({ message }: any) {
      return message.replace(/^undefined( is not an object).*/s, `${OFFENDER}$1${QUOTES_CALLER}`);
    }
  });
}

const REPLACED = "Array Date FinalizationRegistry Function Math Promise Proxy Symbol WeakMap WeakRef WeakSet".split(
  " ",
);
/** What a class says when it is called. */
export function refusalOfCall({ name, prelude, classNode }: Fn) {
  try {
    if (prelude && REPLACED.includes(name)) (globalThis as any)[name]();
  } catch ({ message }: any) {
    return message as string;
  }
  return `Cannot call a class constructor ${classNode.id ? `${name} ` : ""}without |new|`;
}
/** Gives what the prelude has put in the place of a built-in the name, the length and the attributes of that. */
export function conform(realm: any, isOurs: (f: unknown) => boolean) {
  const rename = (f: unknown, { name, length }: Function) =>
    Object.defineProperties(f, { name: { value: name }, length: { value: length } });
  for (const name of REPLACED) {
    const [ours, real] = [realm[name], (globalThis as any)[name]];
    if (isOurs(ours)) rename(ours, real);
    for (const [o, model] of [
      [ours, real],
      [ours.prototype, real.prototype],
    ])
      for (const key of o && model ? Reflect.ownKeys(model) : []) {
        const [d, { value, writable, enumerable }] = [
          Object.getOwnPropertyDescriptor(o, key),
          Object.getOwnPropertyDescriptor(model, key)!,
        ];
        if (isOurs(d?.value) && value) rename(d!.value, value);
        if (d?.writable && writable === false) Object.defineProperty(o, key, { writable, enumerable });
      }
  }
}
