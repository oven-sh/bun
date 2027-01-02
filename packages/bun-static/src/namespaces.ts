// A namespace is an object of getters, but Bun describes its exports as data. Where a program could tell, the loader marks it.
// The mark is an internal slot. It changes what a descriptor says, and neither how the object is made nor what it lets be done to it.
//
// Not every getter stands for a variable. Some put off work that Bun has done by then, so the mark has a rule for each.

import { isFunction, type Node } from "./scope";
import { testForCode } from "./skim";

/** As "exportOf" of the prelude. */
export const Rule = {
  /** It may run code of the program, or keep statements from being prebuilt. It is described as the getter that it is. */
  GETTER: 0,
  /** In a cycle, it may get its value later than in Bun, or lack its dead zone. Until then it is described as a getter, so that a copy gets that too. */
  ONCE_DEFINED: 1,
  DATA: 2,
  /** A member of a built-in module. It is data, unless the engine would have to start for it. */
  BUILT_IN: 3,
} as const;
export type Rule = (typeof Rule)[keyof typeof Rule];
/** For what a module exports from a built-in one. A sealed build cannot load most of those, and would leave all that depends on the descriptor. */
export const ruleForBuiltins = (sealed?: boolean) => (sealed ? Rule.GETTER : Rule.BUILT_IN);
/** The literal for a mark. */
export const rulesOf = (usual: Rule, all: [string, Rule][] = []) =>
  JSON.stringify(usual + all.map(([key, rule]) => (rule === usual ? "" : `${rule}<${key}>`)).join(""));
/** It does nothing where the engine runs it. "rules" may also be another namespace. */
export const marking = (namespace: string, rules: string) => `__later.markNamespace?.(${namespace}, ${rules})`;
export const MARKS_NAMESPACES = /\b__later\.(?=markNamespace\?\.\()/;

/** What follows it in those helpers of TypeScript, Rollup, esbuild and Rolldown that copy a module. The last two have it in a variable. */
export const COPIERS = [
  /(?=\([\w$]+, [\w$]+\);\s*(?:if )?\(![\w$]+ \|\| \("get" in [\w$]+ \? ![\w$]+\.__esModule)/,
  /(?=\([\w$]+, [\w$]+\);\s*Object\.defineProperty\([\w$]+, [\w$]+, [\w$]+\.get \? [\w$]+ : \{)/,
  /(?=[;,])(?<=([\w$]+) = [\w.]+)(?=[^]{0,3000}?get: \(.{0,80},\s+enumerable: !\([\w$]+ = \1\()/,
]
  .map(after => after.source)
  .join("|");
/** Those helpers make the same of either kind of descriptor. The traps of a proxy are held to the descriptors of its target. */
export const DESCRIBES = new RegExp(
  `getOwnPropertyDescriptor(?!${COPIERS})|__lookupGetter__|\\bProxy(?:\\(|\\.revocable)`,
);

const ONLY_READS =
  /^(Object\.(keys|values|entries|hasOwn|getOwnPropertyNames)|JSON\.stringify|console\.\w+|(\w+\.)?__(export|exportStar|reExport)\d*)$/;
const GIVES_BACK =
  /^(\w+\.)?(__(toCommonJS|toESM|importStar|importDefault)|_interop(RequireDefault|Namespace[a-zA-Z]*))\d*$/;
const spelling = ({ name, object, property }: Node) => name ?? `${object?.name}.${property?.name}`;

/**
 * Whether code may get hold of a namespace as a whole, other than by its name. "usesOf" finds those of a variable, if it can.
 * With "isPromise", the node is a promise of it.
 */
export function isPassed(start: Node, usesOf: (id: Node) => Iterable<Node> | undefined, isPromise = false) {
  const seen = new Set<Node>();
  function isBound(target: Node | undefined, isPromise: boolean) {
    if (!target || target.type === "ObjectPattern") return false;
    const uses = target.name && usesOf(target);
    return !uses || Iterator.from<Node>(uses).some(n => follow(n, isPromise));
  }
  function follow(n: Node, isPromise: boolean): boolean {
    const { parent: p } = n;
    if (seen.has(n) || p.id === n || p.test === n || (p.key === n && !p.shorthand) || p.property === n) return false;
    if (seen.add(n).size > 500) return true;
    switch (p.type) {
      case "ExpressionStatement":
      case "ForInStatement":
      case "UnaryExpression":
      case "BinaryExpression":
      case "SpreadElement":
        return false;
      case "AwaitExpression":
        return follow(p, false);
      case "SequenceExpression":
        return p.expressions.at(-1) === n && follow(p, isPromise);
      case "LogicalExpression":
      case "ConditionalExpression":
        return follow(p, isPromise);
      case "VariableDeclarator":
        return isBound(p.id, isPromise);
      case "AssignmentExpression":
        return p.right === n && (isBound(p.left, isPromise) || follow(p, isPromise));
      case "MemberExpression": {
        if (!isPromise) return false;
        if (p.parent.callee !== p) return true;
        const [f] = p.parent.arguments;
        if (p.property.name !== "then") return follow(p.parent, true);
        return !f || !isFunction(f) || isBound(f.params[0], false);
      }
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        return p.body === n && (p.parent.callee?.property?.name !== "then" || follow(p.parent, true));
      case "CallExpression":
        return GIVES_BACK.test(spelling(p.callee)) ? follow(p, isPromise) : !ONLY_READS.test(spelling(p.callee));
    }
    return true;
  }
  return follow(start, isPromise);
}

const CALL_OF_COPIER = new RegExp(
  String.raw` = (?:Object\.getOwnPropertyDescriptor(?:${COPIERS})|(?<=enumerable: !\([\w$]+ = )[\w$]+)\([\w$]+, [\w$]+\)`,
  "g",
);
/** Nothing moves. A helper that copies passes -0, since it needs no value, and reading a built-in's member may end the build's run. */
export function withMarksOfBuild(program: string) {
  let isCode: ReturnType<typeof testForCode>;
  return program
    .replace(CALL_OF_COPIER, (call, _, at) =>
      (isCode ??= testForCode(program))(at) ? call.replaceAll(" ", "").replace(")", ",-0)") : call,
    )
    .replace(new RegExp(MARKS_NAMESPACES, "g"), "__build_");
}
/** The build has the engine's built-ins, which this teaches the same before the prelude runs. By tail calls, no frame is added. */
export const WATCH_NAMESPACES = `(__build_marks, refusedExport) => {
  "use strict";
  const { apply, getOwnPropertyDescriptor: describe } = Reflect, { defineProperty, defineProperties, is, keys } = Object;
  function described(o, key, d, isForCopy) {
    if (typeof key === "symbol" || !d?.enumerable || d.configurable) return d;
    const rules = __build_marks.get(o), at = rules.indexOf("<" + key + ">"), rule = d.get ? +rules[at < 0 ? 0 : at - 1] : ${Rule.DATA};
    if (isForCopy && rule === ${Rule.BUILT_IN}) return d;
    try {
      const value = rule === ${Rule.GETTER} ? undefined : o[key];
      if (value !== undefined || rule >= ${Rule.DATA}) return { value, writable: true, enumerable: true, configurable: false };
    } catch {}
    return d;
  }
  function isExport(o, key) {
    const d = describe(o, key);
    return described(o, key, d) !== d;
  }
  function define(o, key, d, isQuiet) {
    // This throws for an invalid one.
    defineProperty({}, key, d);
    const refusal = refusedExport(d, o[key]);
    if (refusal && !isQuiet) throw new TypeError(refusal);
    return isQuiet ? !refusal : o;
  }
  function watch(holder, name, answer) {
    const original = holder[name];
    const watched = { [name](...args) {
      const o = holder === Object.prototype ? this : args[0];
      return __build_marks.has(o) ? answer(() => apply(original, this, args), o, args) : apply(original, this, args);
    } }[name];
    holder[name] = defineProperty(watched, "length", { value: original.length });
  }
  for (const holder of [Object, Reflect]) {
    watch(holder, "getOwnPropertyDescriptor", (original, o, { 1: key, 2: mark }) => described(o, key, original(), is(mark, -0)));
    watch(holder, "defineProperty", (original, o, { 1: key, 2: d }) =>
      isExport(o, key) ? define(o, key, d, holder === Reflect) : original());
  }
  watch(Object, "defineProperties", (original, o, { 1: all }) => {
    if (!all) return original();
    const rest = { ...all };
    for (const key of keys(rest)) if (isExport(o, key)) define(o, key, rest[key]), delete rest[key];
    return defineProperties(o, rest);
  });
  watch(Object, "getOwnPropertyDescriptors", (original, o) => {
    const all = original();
    for (const key of keys(o)) all[key] = described(o, key, all[key]);
    return all;
  });
  watch(Object.prototype, "__lookupGetter__", (original, o, { 0: key }) => isExport(o, key) ? undefined : original());
}`;
