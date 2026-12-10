// The low-level IR: trees of B3 operations with structured control flow. Equal trees are one object.

/** No value, 32 bits, 64 bits, float, double, or the words of a value class. */
export type Kind = "v" | "w" | "i" | "f" | "d" | "tuple";
/** An `op` that begins with a capital is B3's. */
export interface Node {
  id: number;
  op: string;
  kind: Kind;
  args: Node[];
  x: any;
}
export type Operand = Node | number | bigint;
export type Code = Node | false | undefined | Code[];
export interface Procedure {
  name: string;
  params: Node[];
  body: Node;
  inline?: boolean;
}

const nodes = new Map<string, Node>();
export function node(op: string, kind: Kind, args: Node[] = [], x: unknown = ""): Node {
  let key = `${op} ${kind} ${x}`;
  for (const a of args) key += ` ${a.id}`;
  let n = nodes.get(key);
  if (!n) nodes.set(key, (n = { id: nodes.size, op, kind, args, x }));
  return n;
}

export function constant(kind: Kind, value: Operand): Node {
  if (typeof value === "object") {
    if (value.kind !== kind) throw new TypeError(`${value.op} is of kind ${value.kind}, not ${kind}`);
    return value;
  }
  if (kind === "d") value = new BigInt64Array(Float64Array.of(Number(value)).buffer)[0];
  if (kind === "f") value = new Int32Array(Float32Array.of(Number(value)).buffer)[0];
  return node("Const", kind, [], BigInt.asIntN(kind === "w" ? 32 : 64, BigInt(value)));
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
/** A condition that is decided once the whole program has been emitted. */
export const flag = (name: string) => node("flag", "w", [], name);
export const set = (to: Node, value: Operand): Node =>
  to.kind === "tuple"
    ? seq(to.args.map((word, n) => set(word, (value as Node).args[n])))
    : node("set", "v", [to, constant(to.kind, value)]);

/** Evaluates `value` once. `body` must not assign a variable that it is given. */
export function once(value: Node, body: (value: Node) => Code): Node {
  if (!value.args.length) return seq(body(value));
  const name = parameter(`#${value.id}`, value.kind);
  const result = seq(body(name));
  return result === NOTHING ? result : node("let", result.kind, [name, value, result]);
}
/** Has the value of its last part. */
export function seq(...code: Code[]): Node {
  const parts = (code as unknown[]).flat(Infinity).filter(n => n && n !== NOTHING) as Node[];
  return parts.length === 1 ? parts[0] : node("seq", parts.at(-1)?.kind ?? "v", parts);
}
export function when(condition: Node, then: Code, otherwise?: Code): Node {
  const [a, b] = [seq(then), seq(otherwise)];
  return condition === YES ? a : condition === NO ? b : node("if", "v", [condition, a, b]);
}
export function choose(condition: Node, a: Node, other: Operand): Node {
  const b = constant(a.kind, other);
  return condition === YES ? a : condition === NO ? b : node("if", a.kind, [condition, a, b]);
}
export const not = (a: Node) => choose(a, NO, YES);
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
export const goto = (name: string) => node("goto", "v", [], name);
export const ret = (value?: Node) => node("return", "v", value ? wordsOf(value) : []);
export const OOPS = node("oops", "v");
/** `result` is a variable, or a tuple of them. */
export const call = (name: string, args: Node[], result = tuple([])) =>
  node("call", "v", [result, ...args.flatMap(wordsOf)], name);
