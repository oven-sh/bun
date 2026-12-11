// Types and ownership for code that stays unmodified, in a file of their own. The README has the syntax.

import { parseExpressionAt } from "acorn";
import type { Class } from "./infer";
import { children, isFunction, type Fn, type Node } from "./scope";
import * as T from "./types";

const PRIMITIVES = new Map(
  Object.entries({ undefined: T.UNDEF, null: T.NULL, boolean: T.BOOL, number: T.NUMBER, string: T.STRING }),
);

/** The bundler tells names apart by appending a number. */
export const sameName = (written: string, actual: unknown) =>
  typeof actual === "string" && actual.startsWith(written) && /^\d*$/.test(actual.slice(written.length));
const nameOf = (fn: Fn) => fn.name || fn.node.parent?.left?.property?.name;
const isInside = (fn: Fn | null | undefined, name: string): boolean =>
  !!fn && (sameName(name, nameOf(fn)) || isInside(fn.parent, name));

function matches(pattern: Node, n: Node, exact = false): boolean {
  if (pattern.name === "_") return true;
  if (pattern.type !== n.type) return false;
  if (n.type === "Identifier") return exact ? pattern.name === n.name : sameName(pattern.name, n.name);
  if (n.type === "Literal") return pattern.value === n.value;
  if (n.type === "TemplateElement") return pattern.value.raw === n.value.raw;
  if (pattern.optional !== n.optional) return false;
  const [expected, actual] = [children(pattern), children(n)];
  if (pattern.operator !== n.operator || pattern.computed !== n.computed || expected.length !== actual.length)
    return false;
  return expected.every((p, at) => matches(p, actual[at], p === pattern.property && !pattern.computed));
}

export const UNREACHED: T.Kind = { bits: 0, has: () => false };
export const EARLY_CLOCK = "build Date.now";
export const rulesOf = (text: string) => text.split("\n").map(line => line.replace(/(^|\s)#.*/, "").trim());

export interface Expectation {
  kind: T.Kind;
  rule: string;
}

export class Signatures {
  expected = new Map<Node, Expectation[]>();
  generic = new Set<Fn>();
  weak: (Expectation & { key: string })[] = [];
  acyclic = false;
  sparse = false;
  #aliases = new Map([["unreached", UNREACHED]]);
  #names = new Set<string>();

  constructor(
    text: string,
    main: Fn,
    source: string,
    private realm: any,
  ) {
    const files = [...source.matchAll(/^\/\/ (.+)$/gm)];
    const all: { node: Node; fn: Fn; file: string }[] = [];
    const visit = (node: Node, fn: Fn, file: string) => {
      all.push({ node, fn: (fn = node.ctor ?? node.fn ?? fn), file });
      this.#names.add(nameOf(fn));
      for (const child of children(node)) visit(child, fn, file);
    };
    if (text) for (const s of main.node.body) visit(s, main, files.findLast(f => f.index < s.start)?.[1] ?? "");

    let scope = all;
    rulesOf(text).forEach((line, n) => {
      const rule = `signature ${n + 1}, \`${line}\``;
      const found = <E>(list: E[]) => {
        if (!list.length) throw new BrokenRule("it matches nothing");
        return list;
      };
      let m;
      try {
        if (line === "acyclic") this.acyclic = true;
        else if (line === "sparse") this.sparse = true;
        else if ((m = /^type (\w+) = (.+)$/.exec(line))) this.#aliases.set(m[1], this.#kind(m[2]));
        else if ((m = /^weak (.+)\.([\w$]+)$/.exec(line))) this.weak.push({ kind: this.#kind(m[1]), key: m[2], rule });
        else if ((m = /^in (\S+)(?: (\S+))?$/.exec(line))) {
          const [, path, name] = m;
          scope = found(
            all.filter(({ file, fn }) => (path === "*" || file.includes(path)) && (!name || isInside(fn, name))),
          );
        } else if ((m = /^generic ([\w$ ]+)$/.exec(line))) {
          for (const name of m[1].split(/ +/))
            for (const { fn } of found(
              scope.filter(({ node, fn }) => (isFunction(node) || node.ctor) && sameName(name, nameOf(fn))),
            ))
              this.generic.add(fn);
        } else if ((m = /^(.+): ([^:]+)$/.exec(line))) {
          const pattern = parseExpressionAt(m[1], 0, { ecmaVersion: "latest" });
          if (pattern.end < m[1].length) throw new BrokenRule("it is not one expression");
          const kind = this.#kind(m[2]);
          for (const { node } of found(
            scope.filter(({ node }) => isRead(node) && matches((pattern as Node).expression ?? pattern, node)),
          ))
            this.expected.set(node, [...(this.expected.get(node) ?? []), { kind, rule }]);
        } else if (line && line !== EARLY_CLOCK) throw new BrokenRule("it is not a rule");
      } catch (error) {
        throw new BrokenRule(`${rule}: ${(error as Error).message}`);
      }
    });
  }

  /** Only what never changes about a class may be asked, because inference does not ask again. */
  #kind(text: string): T.Kind {
    text = text.trim();
    for (const [operator, quantifier] of [
      ["|", "some"],
      ["&", "every"],
    ] as const) {
      if (!text.includes(operator)) continue;
      const kinds = text.split(operator).map(part => this.#kind(part));
      const bits = kinds.map(k => k.bits).reduce((a, b) => (operator === "|" ? a | b : a & b));
      return { bits, has: c => kinds[quantifier](k => k.has(c)) };
    }
    if (text[0] === "!") {
      const { bits, has } = this.#kind(text.slice(1));
      return { bits: ~bits, has: c => !has(c) };
    }
    const classes = (has: (c: Class) => boolean) => ({ bits: 0, has });
    if (this.#aliases.has(text)) return this.#aliases.get(text)!;
    if (PRIMITIVES.has(text)) return { bits: PRIMITIVES.get(text)!, has: () => false };
    if (/^(object|array|typed|function|symbol)$/.test(text)) return classes(c => c.kind === text);
    if (text === "plain")
      return classes(c => c.kind === "object" && !c.inherited && (!c.proto || c.proto === this.realm.Object.prototype));
    if (/^\{.+\}$/.test(text)) {
      const keys = text
        .slice(1, -1)
        .split(",")
        .map(key => key.trim());
      return classes(c => keys.every(key => c.literalKeys?.includes(key)));
    }
    const name = text.replace(/^@/, "");
    if (!name || !(Object.hasOwn(this.realm, text) || this.#names.values().some(known => sameName(name, known))))
      throw new BrokenRule(`there is no type or function "${name}"`);
    if (text[0] === "@") return classes(c => isInside(c.origin, name));
    const inherits = (proto: object | null): boolean =>
      !!proto &&
      (sameName(name, Object.getOwnPropertyDescriptor(proto, "constructor")?.value?.name) ||
        inherits(Object.getPrototypeOf(proto)));
    return classes(c => sameName(name, c.name) || inherits(c.proto));
  }
}

/** Whether lowering evaluates the node as a value of its own. */
function isRead(n: Node): boolean {
  const p = n.parent;
  if (!/^(Identifier|(This|Member|Call|New)Expression)$/.test(n.type)) return false;
  if (
    p.id === n ||
    p.params?.includes(n) ||
    p.param === n ||
    p.label === n ||
    (p.key === n && !p.computed) ||
    (p.property === n && !p.computed)
  )
    return false;
  if (
    /^(ArrayPattern|RestElement|UpdateExpression)$/.test(p.type) ||
    p.operator === "delete" ||
    (p.value === n && p.parent.type === "ObjectPattern")
  )
    return false;
  return (
    !(p.left === n && /^(Assignment|For)/.test(p.type)) &&
    !(p.callee === n && p.type === "CallExpression" && n.type === "MemberExpression")
  );
}

/** The build was asked for something that does not hold, which is no reason to fall back. */
export class BrokenRule extends Error {}
