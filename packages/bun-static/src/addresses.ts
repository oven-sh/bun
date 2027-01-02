// Finds the variables that may own bytes whose address native code has. See "Held variables" in DESIGN.md.

import { lastUpTo } from "./origins";
import { statementsOf } from "./parse";
import { boundNames, children, isClass, isFunction, type Fn, type Node, type Scope, type Var } from "./scope";
import { cutsOf } from "./skim";
import type { ProgramText } from "./text";

/** Whether it may give addresses to native code. */
export const usesFFI = (text: ProgramText) =>
  text.has(/\bbun:ffi\b|\bFFI\b/) && text.has(/\b(ptr|dlopen|linkSymbols|CFunction|JSCallback|cc)\b/);

/** The declaration of a native function, which may be given a buffer itself. */
const SYMBOL =
  /(?<![\w$])([\w$]+)"?:\s*\{\s*(?:returns:[^{}]{0,80})?args:\s*\[[^\]]{0,800}(?:ptr|pointer|buffer|cstring)/g;
/** How many indirect uses are followed: in any case, and for each direct one. */
const [ALLOWANCE, ALLOWANCE_PER_USE] = [256, 4];
/** How many characters are parsed for those, and how far a common name is followed. */
const [MAX_PARSED, NEAR] = [4 << 20, 64 << 10];
/** How many variables of a scope a closure may get without using them. */
const MAX_SHARED = 16;
/** After so many nodes, a variable is taken to have to do with an address. */
const MAX_RELATED = 2000;

/** The places where a name is spelled. Only the declarations that have one are parsed. */
class Names {
  #cuts: number[];
  #parsed = new Set<number>();
  #nodes = new Map<string, Node[]>();
  #positions = new Map<string, number[]>();
  #credit = MAX_PARSED;
  constructor(private source: string) {
    this.#cuts = [...cutsOf(source), source.length];
    for (const { 0: word, index } of source.matchAll(/[\w$\x80-\uffff]+/g))
      this.#positions.get(word)?.push(index) ?? this.#positions.set(word, [index]);
  }
  /** A key is a dot and a property, a variable of the top level, or any other with the position of its function. */
  find(key: string, most: number): Node[] {
    const cuts = this.#cuts;
    const isProperty = key[0] === ".";
    const mayBeIt = (at: number) => isProperty || this.source[at - 1] !== "." || this.source[at - 2] === ".";
    const positions = this.#positions.get(key.slice(+isProperty))?.filter(mayBeIt) ?? [];
    // A name that is all over the program is only followed near where it has turned up.
    const known = this.#nodes.get(key)?.at(-1).start;
    for (const some of [positions, positions.filter(at => Math.abs(at - known) < NEAR)]) {
      const pieces = new Set(some.map(at => lastUpTo(cuts, at))).difference(this.#parsed);
      const size = most === Infinity ? 0 : pieces.values().reduce((sum, n) => sum + cuts[n + 1] - cuts[n], 0);
      if (size > this.#credit / 2) continue;
      this.#credit -= size;
      for (const piece of pieces) this.#parse(piece);
    }
    const found = this.#nodes.get(key) ?? [];
    return isProperty && found.length > most ? [] : found;
  }
  #parse(piece: number) {
    if (this.#parsed.size === this.#parsed.add(piece).size) return;
    const all: Node[] = [];
    try {
      for (const s of statementsOf(this.source, this.#cuts[piece], this.#cuts[piece + 1])) all.push(s);
    } catch {
      // The cut is wrong, and an earlier statement goes past it.
      if (piece) this.#parse(piece - 1);
    }
    const owners = new Map<Node, Node>();
    const declared = new Set<string>();
    for (const n of all) {
      const inner = isFunction(n) ? n : owners.get(n);
      for (const child of children(n)) ((child.parent = n), owners.set(child, inner), all.push(child));
      for (const id of n.params?.flatMap(boundNames) ?? []) declared.add(`${id.name} ${n.start}`);
      for (const id of boundNames(n.id ?? n.param)) declared.add(`${id.name} ${owners.get(n)?.start}`);
    }
    for (const n of all) {
      const p = n.parent;
      const isProperty = p && (p.property ?? p.key ?? p.imported) === n && (!p.computed || n.type === "Literal");
      if (!isProperty && n.type !== "Identifier") continue;
      let owner = owners.get(p.id === n ? p : n);
      while (owner && !declared.has(`${n.name} ${owner.start}`)) owner = owners.get(owner);
      n.spelled = isProperty ? `.${n.name ?? n.value}` : owner ? `${n.name} ${owner.start}` : n.name;
      this.#nodes.getOrInsert(n.spelled, []).push(n);
    }
  }
}

/** What gets the value of this node, if that has a name. */
function targetOf(n: Node, p: Node = n.parent): Node {
  if (p.init === n) return p.id;
  if (p.value === n && p.kind !== "constructor") return p.key;
  if (p.right === n && p.type.startsWith("Assignment")) return p.left.property ?? p.left;
}
/** The value that this name is given, or false if it is only declared. */
function definitionAt(n: Node, p: Node = n.parent): Node {
  if (p.id === n) return p.type === "VariableDeclarator" ? (p.init ?? false) : p;
  if (p.key === n) return p.value ?? false;
  if (p.left === n && p.type.startsWith("Assignment")) return p.right;
  if (p.params?.includes(n) || p.parent?.type === "ObjectPattern") return false;
}
/** As in `start(1);`, which neither passes anything of its caller nor gives that anything. */
const isIdleCall = (callee: Node, call: Node = callee.parent) =>
  call.callee === callee &&
  callee.type === "Identifier" &&
  call.parent.type === "ExpressionStatement" &&
  call.arguments.every((n: Node) => n.type === "Literal");

/** What a name has: a function that leads to an address, the result of a call of one, or a function that is given such a result, or such a function as that argument. */
type Role = "function" | "result" | "taker" | number;

/** The ends of the expressions that may lead to `ptr` or to a native function, in order. The nearest callers are found first. */
export function findAddressings(text: ProgramText): number[] {
  if (!usesFFI(text)) return [];
  const names = new Names(text.source);
  const [direct, indirect] = [0, 1].map(() => new Map<string, [string, Role]>());
  const ends = new Set<number>();
  function add(key: string | undefined, role: Role, to: typeof direct) {
    if (key && !direct.has(`${key} ${role}`)) to.set(`${key} ${role}`, [key, role]);
  }
  function pass(n: Node, role: Role, { callee, arguments: given } = n.parent) {
    if (given?.includes(n))
      add((callee.property ?? callee).spelled, role === "function" ? given.indexOf(n) : "taker", indirect);
  }
  /** Up to the nearest function that has a name. */
  function climb(n: Node, role: Role | undefined, to: typeof direct) {
    let { end } = n;
    for (let p: Node, isOutside = false; (p = n.parent); n = p) {
      const target = targetOf(n);
      // The variables that it initializes count too.
      if (p.init === n || (p.type === "ForOfStatement" && p.right === n)) end = n.end;
      if (isFunction(p) || isClass(p)) {
        ends.add(end);
        [role, to, isOutside] = ["function", indirect, true];
        add(p.id?.spelled, role, to);
        if (p.type.endsWith("Declaration")) break;
      } else if (target) {
        if (role) add(target.spelled, role, to);
        if (role === "function" && isOutside && target.spelled) break;
        if (p.type !== "AssignmentExpression") role = undefined;
      } else if (p.callee || p.tag) {
        if (role) pass(n, role);
        if (n.property?.name !== "bind") [role, to] = [role === "function" ? "result" : undefined, indirect];
      } else if (!/^(Conditional|Logical|Sequence|Chain|Await)/.test(p.type) && p.property?.name !== "bind")
        role = undefined;
    }
    ends.add(end);
  }
  function follow(key: string, role: Role, to: typeof direct, most: number) {
    for (const id of names.find(key, most)) {
      const n = id.parent.property === id ? id.parent : id;
      const [p, defined] = [n.parent, definitionAt(n)];
      const f = isClass(defined) ? defined.body.body.find((m: Node) => m.kind === "constructor")?.value : defined;
      if (role === "taker") isFunction(f) && ends.add(f.body.start);
      else if (typeof role === "number")
        for (const name of boundNames(f?.params?.[role])) add(name.spelled, "result", to);
      else if (p.imported === n) add(p.local.name, role, to);
      else if (p.key === n && p.parent.type === "ObjectPattern")
        for (const name of boundNames(p.value)) add(name.spelled, role, to);
      else if (defined === undefined && !isIdleCall(n) && (role === "function" || p.callee === n))
        climb(n, "function", to);
      else pass(n, role);
    }
  }
  for (const name of ["ptr", ...text.all(SYMBOL)]) add(`.${name}`, "function", direct);
  for (const [key, role] of direct.values()) follow(key, role, direct, Infinity);
  const most = ALLOWANCE + (1 + ALLOWANCE_PER_USE) * ends.size;
  // The callers of the functions that have a direct use are always followed.
  let nearest = indirect.size;
  for (const [key, role] of indirect.values())
    if (nearest-- > 0 || ends.size < most) follow(key, role, indirect, nearest < 0 ? most - ends.size : most);
  return [...ends].sort((a, b) => a - b);
}

/** Whether one of them ends in that range. */
const hasAddressing = (ends: number[], from: number, to: number) => ends[lastUpTo(ends, to)] >= from;

/** Not if it only has tail calls, like `text => ptr(encode(text))`. See `keep_addressed` for what keeps those bytes. */
export function needsHolds({ node, isSloppy }: Fn, ends: number[]) {
  if (!hasAddressing(ends, node.start, node.end)) return false;
  if (!isFunction(node) || node.async || node.generator) return true;
  const left = new Set(ends.slice(lastUpTo(ends, node.start - 1) + 1, lastUpTo(ends, node.end) + 1));
  const tails = [node.body];
  for (const n of tails) {
    if (n.type === "BlockStatement") for (const s of n.body) tails.push(s);
    else if (/^(If|Conditional|Logical|Return)/.test(n.type))
      tails.push(...[n.consequent, n.alternate, n.right, n.argument].filter(Boolean));
    else if (n.type === "CallExpression" && !(isSloppy && n.callee.object && n.callee.property.name !== "ptr"))
      // The second is for the variable that has this function.
      left.delete(n.callee.end) && left.delete(node.end);
  }
  return left.size > 0;
}

const isComputed = (n?: Node) => /^(Binary|Update|TemplateLiteral)/.test(n?.type);
/** Arithmetic shows that it has numbers or texts. */
const isScalar = (v: Var) =>
  (!v.reassigned && isComputed(v.initializer)) ||
  v.refs.some(({ node, node: { parent: p } }) =>
    p?.type === "AssignmentExpression"
      ? p.left === node && /^[^&|?=]/.test(p.operator)
      : p?.type === "UpdateExpression",
  );
const isOrdinary = (v: Var) => /^(var|let|const)$/.test(v.kind) && !v.captured && v.name !== "%record";
function statementAround(n: Node) {
  while (n.parent && !/(Statement|Declarator)$/.test(n.parent.type)) n = n.parent;
  return n;
}
const isBeside = (n: Node, ends: number[], { start, end } = statementAround(n)) => hasAddressing(ends, start, end);
const isUsedBeside = (v: Var, ends: number[]) =>
  hasAddressing(ends, v.ready, v.ready) || v.refs.some(r => isBeside(r.node, ends));
/** Whether statements link it to a variable of its function that is used beside an address. */
function isRelated(first: Var, ends: number[]) {
  const [linked, seen] = [new Set([first]), new Set<Node>()];
  for (const v of linked) {
    if (isUsedBeside(v, ends)) return true;
    const nodes = [v.initializer ?? [], v.refs.map(r => r.node)].flat().map(statementAround);
    for (const n of nodes) {
      if (seen.size === seen.add(n).size) continue;
      if (seen.size > MAX_RELATED) return true;
      if (n.v?.fn === first.fn && !n.v.value && !linked.has(n.v) && !isScalar(n.v)) linked.add(n.v);
      for (const child of children(n)) nodes.push(child);
    }
  }
  return false;
}
export function isHeld(v: Var, ends: number[]) {
  const { start, end } = v.scope.node;
  // It may take over from a variable that gets another value.
  const mayHaveOlder = v.captured || v.early || v.initializer?.v?.reassigned;
  if (!hasAddressing(ends, mayHaveOlder ? start : Math.max(start, v.ready), end) || isScalar(v)) return false;
  return !isOrdinary(v) || isRelated(v, ends);
}
const collects = (n: Node) => /^(push|add|set)$/.test(n.parent?.property?.name);
/** A wait may be long, so an ordinary variable only outlasts one if it is used beside an address, or collects values. */
export const isHeldWhileWaiting = (v: Var, ends: number[]) =>
  !isOrdinary(v) || isUsedBeside(v, ends) || v.refs.some(r => collects(r.node));
const isGivenToPtr = (v?: Var) =>
  v?.refs.some(({ node }) => {
    const callee = node.parent?.callee?.expressions?.at(-1) ?? node.parent?.callee;
    return callee && /^ptr\d*$/.test((callee.property ?? callee).name);
  });
/** As in the engine, an ordinary one must also be read after the wait. Not so if `ptr` itself gets it, or something that it collects. */
export const needsLaterRead = (v: Var) =>
  isOrdinary(v) &&
  !isGivenToPtr(v) &&
  !v.refs.some(({ node }) => collects(node) && isGivenToPtr(node.parent.parent.arguments?.at(-1)?.v));
/** The transpiler puts the value of a variable in the place of its only use. */
export const isHeldOperand = (n: Node, ends: number[]) =>
  /^(Call|New|Await|Array|Object)Expression$/.test(n.type) &&
  (n.parent?.object === n || n.parent?.arguments?.includes(n)) &&
  isBeside(n, ends);

/** In the engine, the closures of a scope share its variables. So one that may have an address gets those of the closures that take one. */
export function shareHeld(functions: Fn[], ends: number[]) {
  const known = new Map<Scope, Var[]>();
  const isShared = (v: Var) =>
    /^(var|let|const|param)$/.test(v.kind) &&
    v.name[0] !== "%" &&
    !v.value &&
    v.refs.some(({ fn }) => fn !== v.fn && hasAddressing(ends, fn.node.start, fn.node.end)) &&
    !isScalar(v);
  for (const fn of ends.length ? functions : []) {
    if (!fn?.parent?.parent || fn.prelude || fn.shared || fn.isSloppy !== fn.parent.isSloppy) continue;
    const { node, parent } = fn;
    if (fn.classNode || !isFunction(node) || node.parent.type === "MethodDefinition") continue;
    if (!(node.start >= parent.node.body?.start) || !hasAddressing(ends, parent.node.start, parent.node.end)) continue;
    const isVisible = (v: Var, s = fn.scope): boolean =>
      s === v.scope || (!!s && !s.vars.has(v.name) && isVisible(v, s.parent!));
    const scopes = new Set([...fn.free].flatMap(v => (v.fn === parent && isUsedBeside(v, ends) ? v.scope : [])));
    const shared = [...scopes]
      .flatMap(scope =>
        known.getOrInsertComputed(scope, () => [...scope.vars.values()].filter(isShared).slice(0, MAX_SHARED)),
      )
      .filter(v => !fn.free.has(v) && (node.createdAt ?? node.start) > v.ready && isVisible(v));
    if (shared.length) for (const v of (fn.shared = shared)) fn.free.add(v);
  }
}
