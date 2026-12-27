// The low-level IR: trees of machine operations with structured control flow. Equal trees are one object.

import { masksOfValues } from "./stale";

/** No value, 32 bits, 64 bits, float, double, or the words of a value class. */
export type Kind = "v" | "w" | "i" | "f" | "d" | "tuple";
/** An `op` that begins with a capital is the back end's. */
export interface Node {
  id: number;
  op: string;
  kind: Kind;
  args: Node[];
  x: any;
}
/** A string stands for an address that is put into the text later. */
export type Operand = Node | number | bigint | string;
export type Code = Node | false | undefined | Code[];
export interface Procedure {
  name: string;
  params: Node[];
  body: Node;
  inline?: boolean;
  /** The size up to which it is inlined, if that is not the usual one. */
  small?: number;
  /** No stack trace that is made below it is of interest. */
  endsTraces?: boolean;
  /** Its frame lasts until the program ends, or past an error for want of memory. */
  mindsLitter?: boolean;
  /** It has a loop that carries a reference. */
  litters?: boolean;
  /** See turns.ts. */
  hasTurns?: boolean;
  isHeavy?: boolean;
  /** It is a part of an instruction. */
  isOutlined?: boolean;
}

const nodes: Node[] = [];
/** Pairs of the hash of a node's parts and its id plus one, with linear probing. */
let table = new Int32Array(1 << 16);
function growTable() {
  const old = table;
  table = new Int32Array(4 * old.length);
  for (let from = 0, mask = table.length - 2; from < old.length; from += 2) {
    if (!old[from + 1]) continue;
    let at = old[from] & mask;
    while (table[at + 1]) at = (at + 2) & mask;
    table[at] = old[from];
    table[at + 1] = old[from + 1];
  }
}
function numberOf(x: string | number) {
  if (typeof x === "number") return x;
  let hash = 0;
  for (let n = 0; n < x.length; n++) hash = (Math.imul(hash, 131) + x.charCodeAt(n)) | 0;
  return hash;
}
function same(a: unknown[], b: unknown[]) {
  for (let n = 0; n < a.length; n++) if (a[n] !== b[n]) return false;
  return a.length === b.length;
}
const mix = (hash: number, n: number) => (Math.imul(hash ^ (hash >>> 15) ^ n, 0x9e3779b1) + 1) | 0;
const NO_ARGUMENTS: Node[] = [];
export function node(op: string, kind: Kind, args = NO_ARGUMENTS, x: unknown = ""): Node {
  let hash = mix(op.charCodeAt(0) + (op.length << 8), kind.charCodeAt(0) << 16);
  if (typeof x === "string" || typeof x === "number") hash = mix(hash, numberOf(x));
  else if (typeof x === "bigint") hash = mix(hash, (Number(x) / 2 ** 32) ^ Number(x));
  else for (const part of x as (string | number)[]) hash = mix(hash, numberOf(part));
  for (let n = 0; n < args.length; n++) hash = mix(hash, args[n].id);
  hash ^= hash >>> 15;
  let at = hash & (table.length - 2);
  for (; table[at + 1]; at = (at + 2) & (table.length - 2)) {
    if (table[at] !== hash) continue;
    const n = nodes[table[at + 1] - 1];
    if (n.op === op && n.kind === kind && same(n.args, args) && (Array.isArray(x) ? same(x, n.x) : x === n.x)) return n;
  }
  const made = { id: nodes.length, op, kind, args, x };
  table[at] = hash;
  table[at + 1] = nodes.push(made);
  if (4 * nodes.length > table.length) growTable();
  return made;
}

const [words, integers] = [new Map<number | bigint, Node>(), new Map<number | bigint, Node>()];
export function constant(kind: Kind, value: Operand): Node {
  if (typeof value === "object") {
    if (value.kind !== kind) throw new TypeError(`${value.op} is of kind ${value.kind}, not ${kind}`);
    return value;
  }
  if (typeof value === "string") return node("Const", kind, [], value);
  if (kind === "d") value = new BigInt64Array(Float64Array.of(Number(value)).buffer)[0];
  if (kind === "f") value = new Int32Array(Float32Array.of(Number(value)).buffer)[0];
  const known = kind === "w" ? words : kind === "i" ? integers : undefined;
  let found = known?.get(value);
  if (!found) {
    found = node("Const", kind, [], BigInt.asIntN(kind === "w" ? 32 : 64, BigInt(value)));
    known?.set(value, found);
  }
  return found;
}
export const int = (value: Operand) => constant("i", value);
export const NO = constant("w", 0);
export const YES = constant("w", 1);
export const NOTHING = node("seq", "v");

const binary = (op: string, kind?: Kind) => (a: Node, b: Operand) => node(op, kind ?? a.kind, [a, constant(a.kind, b)]);
export const [add, sub, mul, mulHigh, div, mod, umod, bitAnd, bitOr, bitXor] =
  "Add Sub Mul MulHigh Div Mod UMod BitAnd BitOr BitXor".split(" ").map(op => binary(op));
export const [eq, ne, lt, le, gt, ge, below] = "Equal NotEqual LessThan LessEqual GreaterThan GreaterEqual Below"
  .split(" ")
  .map(op => binary(op, "w"));
export const [shl, sar, shr] = ["Shl", "SShr", "ZShr"].map(
  op => (a: Node, b: Operand) => node(op, a.kind, [a, constant("w", b)]),
);
export const signed = (a: Node) => node("SExt32", "i", [constant("w", a)]);
export const unsigned = (a: Node) => node("ZExt32", "i", [constant("w", a)]);
export const low = (a: Node) =>
  a.kind === "w" ? a : a.op === "SExt32" || a.op === "ZExt32" ? a.args[0] : node("Trunc", "w", [int(a)]);
export const bits = (a: Node) => node("BitwiseCast", a.kind === "d" ? "i" : "d", [a]);
export const toDouble = (a: Node) => node("IToD", "d", [a]);
export const toInteger = (a: Node) => node("DToI", "i", [constant("d", a)]);

export const tuple = (words: Node[]) => node("tuple", "tuple", words);
export const wordsOf = (a: Node) => (a.kind === "tuple" ? a.args : [a]);
export const variable = (name: string, kind: Kind = "i") => node("variable", kind, [], name);
export const parameter = (name: string, kind: Kind = "i") => node("bound", kind, [], name);
export const slot = (name: string, size: number) => node("slot", "i", [], [size, name]);
/** One that the collector skips, unless the latest `using` has its id. */
export const slotOf = (id: number, name: string, size: number, wholes: number, numbers: number) =>
  node("slot", "i", [], [size, name, 0, wholes, numbers, id]);
export const using = (ids: number[]) => node("using", "v", [], ids);
/** One that is filled from its start, for calls that are given its address and do not keep it. At other times the collector skips it. */
export const listSlot = (name: string, size: number) => node("slot", "i", [], [size, name, 1, ...masksOfValues(size)]);
/** What a variable is sure to have: a number, or a whole value. See AOTStaticCode.h. Any other may have anything. */
export const CONTENTS = new Map<Node, "N" | "V">();
export const declared = (variable: Node, content: "N" | "V") => (CONTENTS.set(variable, content), variable);
/** A condition that is decided once the whole program has been emitted. */
export const flag = (name: string) => node("flag", "w", [], name);
export const set = (to: Node, value: Operand): Node =>
  to.kind === "tuple"
    ? seq(to.args.map((word, n) => set(word, (value as Node).args[n])))
    : node("set", "v", [to, constant(to.kind, value)]);

/** Evaluates `value` once. `body` must not assign a variable that it is given. */
export function once(value: Node, body: (value: Node) => Code): Node {
  if (!value.args.length) return sequence(body(value));
  const name = node("bound", value.kind, undefined, value.id);
  const result = sequence(body(name));
  return result === NOTHING ? result : node("let", result.kind, [name, value, result]);
}
function flatten(code: Code[], parts: Node[]) {
  for (let n = 0; n < code.length; n++) {
    const part = code[n];
    if (Array.isArray(part)) flatten(part, parts);
    else if (part && part !== NOTHING) parts.push(part);
  }
  return parts;
}
/** Has the value of its last part. */
export const seq = (...code: Code[]) => sequence(code);
function sequence(code: Code): Node {
  if (!Array.isArray(code)) return code || NOTHING;
  const parts = flatten(code, []);
  if (!parts.length) return NOTHING;
  return parts.length === 1 ? parts[0] : node("seq", parts[parts.length - 1].kind, parts);
}
export function when(condition: Node, then: Code, otherwise?: Code): Node {
  const [a, b] = [sequence(then), sequence(otherwise)];
  return condition === YES ? a : condition === NO ? b : node("if", "v", [condition, a, b]);
}
export function choose(condition: Node, a: Node, other: Operand): Node {
  const b = constant(a.kind, other);
  return condition === YES ? a : condition === NO ? b : node("if", a.kind, [condition, a, b]);
}
export const not = (a: Node) => choose(a, NO, YES);
/** The heap of a load of what another thread changes. */
export const VOLATILE = 1 << 24;
export const and = (...all: Node[]) => all.reduceRight((rest, a) => (rest === YES ? a : choose(a, rest, NO)), YES);
export const or = (...all: Node[]) => all.reduceRight((rest, a) => (rest === NO ? a : choose(a, YES, rest)), NO);
export const [likely, unlikely] = ["likely", "unlikely"].map(
  op => (a: Node) => (a.op === "Const" ? a : node(op, "w", [a])),
);
export const loop = (condition: Node, ...body: Code[]) => node("loop", "v", [condition, seq(body)]);
export const select = (value: Node, cases: [Code, number[]][], otherwise?: Code) =>
  cases.length
    ? node(
        "switch",
        "v",
        [value, seq(otherwise), ...cases.map(([code]) => seq(code))],
        cases.map(([, labels]) => labels.join(" ")),
      )
    : seq(otherwise);
export const label = (name: string) => node("label", "v", [], name);
/** What follows is at this frame of a stack trace, or at none if it is -1. With `runs`, its calls of the runtime may make one. */
export const atFrame = (frame: number, runs: boolean, isTail = false) =>
  node("at", "v", [], 4 * frame + 2 * +isTail + +runs);
export const goto = (name: string) => node("goto", "v", [], name);
export const ret = (value?: Node, throws = false) => node("return", "v", value ? wordsOf(value) : [], +throws);
/** Whether the call right in front of it has thrown. If that is inlined, its returns mostly tell, without `flag`. */
export const threw = (flag: Node, isHandled: boolean) => node("threw", "w", [flag], +isHandled);
/**
 * Starts a throw from a rare path that otherwise goes on. If it met another throw before it is back on a common path, the
 * back end would take all that for one rare region, and spill on the common path what the calls in there clobber.
 */
export const RESUMES = node("resumes", "v");
export const OOPS = node("oops", "v");
/** `result` is a variable, or a tuple of them. */
export const call = (name: string, args: Node[], result = tuple([])) =>
  node("call", "v", [result, ...args.flatMap(wordsOf)], name);
