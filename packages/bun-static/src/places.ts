// Where a stack trace says that an instruction is. This follows JavaScriptCore, in which only some operations have a position,
// and the others have that of the one before them.

import { isFunction, type Fn, type Node } from "./scope";

/** What a frame is doing. As in frames.h. */
export const [OTHER, CALL, TAIL_CALL, NEW, SUPER, ACCESS, START, CALLBACK, ACTIONS] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
/** Of a constructor that is not written out. */
export const NOWHERE = -1;
/** By `site`. A place is a position and an action, or 0 if it leaves no frame. */
export const places: number[] = [];
export const placeAt = (position: number, action = OTHER) => (position + 2) * ACTIONS + action;
export const positionOf = (place: number) => Math.floor(place / ACTIONS) - 2;

const wrapperOf = (fn: Fn) => fn.node.parent?.callee?.name;
/** Code of a module has no name. */
export function frameName(fn: Fn) {
  const { parent: member, type, isLazy } = fn.node;
  if (!fn.parent || isLazy || wrapperOf(fn) === "__esm") return;
  if (fn.classNode) return fn.name;
  if (type === "StaticBlock") return "";
  if (member?.computed && member.key?.object?.name === "Symbol")
    return `${/^[gs]et$/.test(member.kind) ? `${member.kind} ` : ""}[Symbol.${member.key.property.name}]`;
  return member?.key?.slot && !fn.node.id ? `#${fn.name}` : fn.name;
}

function isStrict(n: Node): boolean {
  return !n || n.type === "ClassBody" || (n.fn ? !n.fn.isSloppy : isStrict(n.parent));
}
export function isTailCall(call: Node) {
  let n = call;
  for (let p; (p = n.parent); n = p) {
    const isLast =
      p.type === "ConditionalExpression"
        ? p.test !== n
        : p.type === "LogicalExpression"
          ? p.right === n
          : p.type === "ChainExpression" || (p.type === "SequenceExpression" && p.expressions.at(-1) === n);
    if (!isLast) break;
  }
  if (n.parent?.type !== "ReturnStatement" && !(isFunction(n.parent) && n.parent.body === n)) return false;
  for (let p; (p = n.parent) && !isFunction(p); n = p) {
    const cleansUp =
      p.type === "TryStatement"
        ? n === p.block || (p.finalizer && n !== p.finalizer)
        : /^For(In|Of)/.test(p.type) || p.body?.some?.((s: Node) => s.kind?.includes("using"));
    if (cleansUp) return false;
  }
  const f = n.parent;
  return !!f && !f.async && !f.generator && !f.isLazy && !f.fn?.classNode && isStrict(f);
}

const PRECEDENCE = new Map(
  "?? ||,&&,|,^,&,== != === !==,< <= > >= in instanceof,<< >> >>>,+ -,* / %,**"
    .split(",")
    .flatMap((level, n) => level.split(" ").map(op => [op, n])),
);
/** Of the whole row of operators, up to a parenthesis. */
function startOfRow(n: Node): number {
  const p = n.parent;
  if (n.prefix) return p?.type === "UnaryExpression" ? startOfRow(p) : n.start;
  const isRight = p?.right?.start === n.start && n.operator !== "**";
  const isInside = p?.left && PRECEDENCE.get(n.operator)! - +isRight >= PRECEDENCE.get(p.operator)!;
  return (n.startOfRow ??= isInside ? startOfRow(p) : n.start);
}
const isSum = (n: Node) => n?.type === "BinaryExpression" && n.operator === "+";
const isText = (n: Node): boolean =>
  isSum(n) ? (n.isText ??= isText(n.right) || isText(n.left)) : typeof n.value === "string" || n.operator === "typeof";
/** Three or more operands are joined in one step. */
const isJoined = (n: Node) =>
  (isSum(n.left) && isText(n.left)) ||
  (isText(n) && (isSum(n.parent) ? n.parent.left === n : n.parent?.operator === "+="));
/** The lowering has a copy with the opposite operator. */
const isUnequal = (n: Node) => n.left?.parent?.operator === "!=";
const isLocal = ({ v }: Node) => v && !v.captured && v.fn.parent && v.kind !== "const";

const SILENT = new Set("const mov jmp br ret is not keep closure array push object param cell seq leq".split(" "));
const isRead = (op: string) => op === "get" || op === "nonnull";

/** `isWritten`: it is the call that the source has, and none of a helper. `before` is the node of an earlier instruction. */
function placeIn(n: Node, op: string, isWritten: boolean, before: Node): number | undefined {
  if (n.type === "Identifier") return n.name === "undefined" ? undefined : placeAt(n.end, ACCESS);
  if (op === "leq" && isUnequal(n)) return placeAt(startOfRow(n));
  if (SILENT.has(op)) return;
  if (!isWritten && op !== "callable" && (n.arguments ?? n.elements ?? n.properties)) {
    while (before && before.parent !== n && before.start >= n.start) before = before.parent;
    if (before?.type === "SpreadElement") return placeAt(n.properties?.length === 1 ? n.start : before.start + 3);
  }
  switch (n.type) {
    case "MemberExpression":
      return placeAt(n.object.end, ACCESS);
    case "CallExpression":
    case "TaggedTemplateExpression": {
      const { type, object, property, end } = n.callee ?? n.tag;
      if (!isWritten) return isRead(op) && object ? placeAt(object.end, ACCESS) : placeAt(end);
      if (object?.name === "Reflect" && property.name === "construct") return placeAt(end, NEW);
      return placeAt(end, type === "Super" ? SUPER : isTailCall(n) ? TAIL_CALL : CALL);
    }
    case "NewExpression":
      return placeAt(n.end - n.callee.end > 1 ? n.callee.end : n.start, isWritten ? NEW : OTHER);
    case "ImportExpression":
      return placeAt(n.start);
    case "AssignmentExpression":
    case "UpdateExpression": {
      const target = n.left ?? n.argument;
      if (target.type.endsWith("Pattern") || isLocal(target)) return;
      if (n.operator === "=") return placeAt((target.object ?? target).end, ACCESS);
      if (op === "set" || !target.object) return placeAt(n.prefix ? n.start + 2 : target.end, ACCESS);
      const isConverted = target.computed && target.property.type !== "Literal" && op === "nonnull";
      return isRead(op) && !isConverted ? placeAt(target.object.end, ACCESS) : undefined;
    }
    case "UnaryExpression":
      return n.operator === "typeof" ? undefined : placeAt(n.operator === "delete" ? n.end : startOfRow(n));
    case "BinaryExpression":
      if (n.operator.startsWith("in")) {
        // In front of parentheses, but behind the comment that names a member of an enum.
        const next = n.left.end + n.operator.length + 2;
        return placeAt(n.right.start - next > 7 ? n.right.start : Math.min(n.right.start, next));
      }
      return isSum(n) && isJoined(n) ? undefined : placeAt(startOfRow(n));
    case "BreakStatement":
    case "ContinueStatement":
    case "ReturnStatement":
    case "ForOfStatement":
      if (op === "load" || op === "store") return;
      while (n && !isFunction(n) && n.type !== "ForOfStatement") n = n.parent;
      return n?.left && placeAt(n.left.end + 1);
    case "AwaitExpression":
    case "YieldExpression":
      return placeAt(n.argument ? Math.min(n.argument.start, n.start + (n.delegate ? 7 : 6)) : n.start);
    case "ClassDeclaration":
    case "ClassExpression":
      return isWritten
        ? placeAt(n.start)
        : n.superClass && placeAt(Math.min(n.superClass.start, (n.id?.end ?? n.start + 5) + " extends ".length));
  }
}

function actionInPrelude({ callee, arguments: args }: Node, op: string) {
  if (op === "new" || callee?.name === "construct" || (callee?.name === "trap" && args[1].value === "construct"))
    return NEW;
  return op === "call" && (callee?.name === "$call" ? args[0] : callee)?.v?.kind === "param" ? CALLBACK : CALL;
}
/** Where a function that awaits is said to be. */
export function positionOfAwait(n: Node) {
  const { argument } = n;
  const isPlaced = /^(Call|New|Member)Expression$/.test(argument?.type);
  return n.left?.end + 1 || (isPlaced ? positionOf(placeIn(argument, "call", true, n)!) : (argument ?? n).start);
}

/** Gives the instructions of one function their places. */
export class Placer {
  #last = 0;
  /** The sites in front of the first one that has a position, which they take. */
  #early: number[] = [];
  #start: number;
  #nodes: Node[] = [];
  #isHeld = false;
  /** For what is no code of the function itself. */
  fixed?: number;

  constructor(readonly fn: Fn) {
    const { node, classNode } = fn;
    const isImplied = classNode && !classNode.body.body.some((m: Node) => m.kind === "constructor");
    this.#start = isImplied
      ? NOWHERE
      : (node.id?.end ??
        (node.type === "FunctionExpression" ? (node.params[0]?.start ?? node.body.start - 2) - 1 : node.start));
    if (node.type === "PropertyDefinition") this.fixed = 0;
  }
  /** For a part of the lowering's node, until that changes. */
  holdAt(node: Node, position: number) {
    this.#see(node);
    this.#moveTo(position);
    this.#isHeld = true;
  }
  /** A pattern stores to a variable that is not in a register. */
  bound({ v, end, parent }: Node) {
    const isInScope = v?.captured || (v?.kind === "param" && this.fn.node.generator);
    if (isInScope && /Property|Pattern/.test(parent?.type) && this.fixed === undefined) this.#moveTo(end);
  }
  #see(node: Node) {
    if (node !== this.#nodes[0] && node.type) [this.#nodes, this.#isHeld] = [[node, this.#nodes[0]], false];
  }
  #moveTo(position: number) {
    this.#last = placeAt(position);
    while (this.#early.length) places[this.#early.pop()!] = this.#last;
  }
  /** Of the sites from `first` on, which belong to a part of the lowering's node. */
  refine(first: number, end: number, { type, start }: Node) {
    if (type === "ArrayPattern" && this.fixed === undefined) places.fill(placeAt(start), first, end);
  }
  note(site: number, node: Node, op: string, x: any) {
    const { fn } = this;
    if (this.fixed !== undefined || fn.prelude)
      return void (places[site] = this.fixed ?? placeAt(0, actionInPrelude(node, op)));
    this.#see(node);
    const isWritten = op === "new" || (op === "call" && "spread" in x);
    const place = !this.#isHeld && placeIn(node, op, isWritten, this.#nodes[1]);
    if (!place) return void (places[site] = this.#last || (this.#early.push(site), placeAt(this.#start)));
    let position = positionOf(place);
    // The initializers of fields are a function of their own, which has no frame.
    if (fn.classNode && (this.#start === NOWHERE || position < fn.node.start || position > fn.node.end))
      position = this.#start;
    else if (place % ACTIONS === SUPER) this.#start = position;
    this.#moveTo(position);
    places[site] = placeAt(position, place % ACTIONS);
  }
}
