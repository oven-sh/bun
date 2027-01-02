// What the fuzzer does with the text of a case: it guards it, and makes it smaller.

import { Checked } from "../../../src/parse";

export type Edit = [start: number, end: number, text: string];
const treeOf = (text: string): any => Checked.parse(text, { ecmaVersion: "latest", preserveParens: true });
const childrenOf = (n: any): any[] =>
  Object.values<any>(n)
    .flat()
    .filter(c => typeof c?.type === "string");
function walk(n: any, enter: (n: any, parent: any) => void, leave?: (n: any) => void, parent?: any) {
  enter(n, parent);
  for (const child of new Set(childrenOf(n))) walk(child, enter, leave, n);
  leave?.(n);
}
/** The edits must not overlap. */
export function edited(text: string, edits: Edit[]) {
  let [result, at] = ["", 0];
  for (const [start, end, other] of edits.toSorted((a, b) => a[0] - b[0]))
    [result, at] = [result + text.slice(at, start) + other, end];
  return result + text.slice(at);
}

/** A round is spoiled if it runs long, makes something large, or changes what other cases use. */
export const GUARDS = `
var $fuel = 2500, $targets = [], $shared = new Set();
// A subclass without a constructor defines its fields on the argument too.
Returner = class { constructor(x) { return $target(x); } };
(function add(x) {
  if (Object(x) !== x || $shared.has(x)) return;
  $shared.add(x), add(Object.getPrototypeOf(x));
  for (const key of Reflect.ownKeys(x)) add(Object.getOwnPropertyDescriptor(x, key).value);
})([Object, Array, String, Number, Boolean, Symbol, Math, Map, Set, Promise, RegExp, Uint8Array, Derived, Returner, List, Table, method, log, note, counter]);
$shared.add(globalThis);
function $step() { if (--$fuel < 0) throw "spoiled"; }
function $isLarge(x) {
  if (typeof x === "bigint") return x > 1n << 300n || x < -1n << 300n;
  if (typeof x === "string") return x.length > 3000;
  return typeof x === "object" && x && !(Number(Object(x = Object.getOwnPropertyDescriptor(x, "length")?.value ?? 0) === x || typeof x === "symbol" ? 0 : x) < 400);
}
function $size(x) {
  for (let n = Math.max(0, $targets.length - 6); n < $targets.length; n++) if ($isLarge($targets[n])) $fuel = -1;
  if ($isLarge(x) || $fuel < 0) $fuel = -1, $step();
  return x;
}
function $target(x) { if ($shared.has(x)) $fuel = -1, $step(); return $targets[$targets.length] = x; }
// A cycle through a proxy is not refused.
Object.setPrototypeOf = (set => (o, above) => {
  for (let p = above; Object(p) === p; p = Object.getPrototypeOf(p)) if (p === o) $fuel = -1, $step();
  return set(o, above);
})(Object.setPrototypeOf);
function $isSpoiled() { const was = $fuel < 0; return $fuel = 2500, $targets = [], was; }
`;
/** Throws if the text does not parse, or has lost the declaration of a name. */
export function guarded(text: string) {
  const edits: Edit[] = [];
  const closers = new Map<any, string>();
  const [used, declared] = [new Set<string>(), new Set<string>()];
  const wrap = (n: any, open: string, close = ")") => {
    edits.push([n.start, n.start, open]);
    closers.set(n, close + (closers.get(n) ?? ""));
  };
  const declare = (n: any): unknown =>
    n &&
    (n.name ? declared.add(n.name) : (n.elements ?? n.properties ?? [n.left ?? n.value ?? n.argument]).map(declare));
  const enter = (n: any, p: any) => {
    [n.id, n.param, ...(n.params ?? [])].forEach(declare);
    if (n.type === "Identifier" && /^[vC]\d/.test(n.name)) used.add(n.name);
    if (!p) return;
    n.isTarget =
      (p.left === n && /^(Assign|For)/.test(p.type)) ||
      /^(Update|Rest|ArrayPattern|ObjectPattern)/.test(p.type) ||
      p.operator === "delete" ||
      (p.isTarget && (p.value === n || p.expression === n));
    // A reduction may make it a target. A case may only assign its own, since the later ones need that of the harness.
    if (n.isTarget && n.name === "log") used.add(n.name);
    if (p.body === n && /^(For|While|DoWhile)/.test(p.type)) wrap(n, "{$step();", "}");
    else if ((p.type === "AssignmentPattern" && p.right === n) || (p.type === "PropertyDefinition" && p.value === n))
      wrap(n, "($step(),");
    else if (p.body === n && p.params && n.type !== "BlockStatement") wrap(n, "($step(),");
    else if (p.body === n && p.params) {
      const at = n.body[0]?.directive ? n.body[0].end : n.start + 1;
      edits.push([at, at, ";$step();"]);
    }
    const isChanged =
      (p.isTarget && p.object === n && n.type !== "Super") ||
      (p.type === "WithStatement" && p.object === n) ||
      (p.arguments?.[0] === n &&
        n.type !== "SpreadElement" &&
        (p.callee.type === "Super" || /^(assign|freeze|seal|prevent|define|setProto)/.test(p.callee.property?.name)));
    if (isChanged) wrap(n, "$target(");
    // Guarded calls are not tail calls. If each passes more arguments, the stack would run out before the fuel.
    if (p.type === "SpreadElement" && n.type === "Identifier") wrap(n, "$size(");
    const isInChain = (n: any): boolean => !!n && (n.optional || isInChain(n.object ?? n.callee));
    if (/^(Binary|Assignment|Update|Call|Array)Expression|^TemplateLiteral/.test(n.type) && !p.quasi && !isInChain(n))
      wrap(n, "$size(");
  };
  walk(treeOf(text), enter, n => closers.has(n) && edits.push([n.end, n.end, closers.get(n)!]));
  if (!used.isSubsetOf(declared)) throw new ReferenceError([...used.difference(declared)].join());
  return edited(text, edits);
}

/** The ways to make it shorter, those that take the most first. */
export function reductions(text: string): Edit[] {
  const edits: Edit[] = [];
  const isExpression = (n: any) => /Expression$|Literal$|^Identifier$/.test(n.type);
  const isStatement = (n: any) => /Statement$|Declaration$/.test(n.type);
  walk(treeOf(text), (n, p) => {
    const put = (other: string) => other.length < n.end - n.start && edits.push([n.start, n.end, other]);
    const source = (c: any) => text.slice(c.start, c.end);
    for (const key of [
      "body",
      "consequent",
      "cases",
      "elements",
      "properties",
      "arguments",
      "params",
      "declarations",
    ]) {
      const list = n[key];
      if (!Array.isArray(list) || list.includes(null) || (key === "params" && n.id?.name === "run_$")) continue;
      for (let size = 1; size <= list.length; size *= 3)
        for (let k = 0; k + size <= list.length; k += size)
          edits.push([list[k].start, list[k + size]?.start ?? list.at(-1).end, ""]);
    }
    const children = childrenOf(n).filter(c => n.computed || (c !== n.property && c !== n.key));
    if (isStatement(n) && !(p.body === n && p.params)) {
      for (const c of children)
        if (c.type === "BlockStatement") put(source(c).slice(1, -1));
        else if (isStatement(c)) put(source(c));
        else if (isExpression(c.init ?? c)) put(source(c.init ?? c) + ";");
    } else if (isExpression(n) && n.type !== "Identifier") {
      for (const other of ["0", "[]", "({})", "log"]) if (other === "0" || n.end - n.start > 12) put(other);
      const inner = n.type === "ParenthesizedExpression" ? childrenOf(n.expression) : [];
      for (const c of [...children, ...inner])
        if (isExpression(c) && (c.type !== "Identifier" || /^[vC]\d/.test(c.name))) put(source(c));
    } else if (n.type === "AssignmentPattern") put(source(n.left));
  });
  const gain = ([start, end, other]: Edit) => end - start - other.length;
  const start = text.indexOf("function run_$");
  const keepsEntry = ([from, to, other]: Edit) => to <= start || from > start || other.includes("function run_$");
  return edits.filter(keepsEntry).sort((a, b) => gain(b) - gain(a));
}
