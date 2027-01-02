// What the input of the back end means. An integer is a signed BigInt here.

export type Value = bigint | number;
export interface Line {
  op: string;
  /** Of its result. */
  type: string;
  operands: Line[];
  /** A constant, a variable, an offset or a callee, of which -1 throws. */
  x?: any;
  /** A switch has its default first, and "x" has the values of the others. */
  to?: number[];
  number: number;
}
export interface Procedure {
  parameters: string[];
  result: string;
  lines: Line[];
  /** By the number of a block. */
  starts: number[];
}
/** A run that meets this proves nothing. */
export const UNSPECIFIED = Symbol();
export const THROWN = Symbol();
export const AREA = 64;

function need(holds: boolean) {
  if (!holds) throw UNSPECIFIED;
}
const view = new DataView(new ArrayBuffer(8));
export const bitsOf = (x: number) => (view.setFloat64(0, x), view.getBigInt64(0));
const u = (a: bigint, bits: number) => BigInt.asUintN(bits, a);
const divisor = (b: any, a: any, bits: number) => (need(b !== 0n && (b !== -1n || a !== -1n << BigInt(bits - 1))), b);
const amount = (b: bigint, bits: number) => b & BigInt(bits - 1);
const OPERATIONS: Record<string, (a: any, b: any, bits: number) => Value | boolean> = {
  Add: (a, b) => a + b,
  Sub: (a, b) => a - b,
  Mul: (a, b) => a * b,
  MulHigh: (a: bigint, b: bigint, bits) => (a * b) >> BigInt(bits),
  Div: (a, b, bits) => a / divisor(b, a, bits),
  Mod: (a, b, bits) => a % divisor(b, a, bits),
  UDiv: (a, b, bits) => u(a, bits) / u(divisor(b, 0n, bits), bits),
  UMod: (a, b, bits) => u(a, bits) % u(divisor(b, 0n, bits), bits),
  Neg: a => -a,
  BitAnd: (a, b) => a & b,
  BitOr: (a, b) => a | b,
  BitXor: (a, b) => a ^ b,
  Shl: (a, b, bits) => a << amount(b, bits),
  SShr: (a, b, bits) => a >> amount(b, bits),
  ZShr: (a, b, bits) => u(a, bits) >> amount(b, bits),
  RotR: (a, b, bits) => (u(a, bits) >> amount(b, bits)) | (a << (BigInt(bits) - amount(b, bits))),
  Clz: (a, _, bits) => bits - (a ? u(a, bits).toString(2).length : 0),
  ...{ Abs: Math.abs, Ceil: Math.ceil, Floor: Math.floor, FTrunc: Math.trunc, Sqrt: Math.sqrt },
  BitwiseCast: a => (typeof a === "bigint" ? (view.setBigInt64(0, a), view.getFloat64(0)) : (need(a === a), bitsOf(a))),
  SExt8: a => BigInt.asIntN(8, a),
  SExt16: a => BigInt.asIntN(16, a),
  SExt32: a => a,
  ZExt32: a => u(a, 32),
  Trunc: a => a,
  IToD: Number,
  DToI: a => (need(Math.abs(a) < 2 ** 63), Math.trunc(a)),
  FloatToDouble: a => a,
  DoubleToFloat: Math.fround,
  Equal: (a, b) => a === b,
  NotEqual: (a, b) => a !== b,
  LessThan: (a, b) => a < b,
  GreaterThan: (a, b) => a > b,
  LessEqual: (a, b) => a <= b,
  GreaterEqual: (a, b) => a >= b,
  Above: (a, b, bits) => u(a, bits) > u(b, bits),
  Below: (a, b, bits) => u(a, bits) < u(b, bits),
  AboveEqual: (a, b, bits) => u(a, bits) >= u(b, bits),
  BelowEqual: (a, b, bits) => u(a, bits) <= u(b, bits),
};
/** By what follows "Load" or "Store", or else by the type. */
const ACCESSES: Record<string, string> = {
  ...{ "8": "Int8", "8S": "Int8", "8Z": "Uint8", "16": "Int16", "16S": "Int16", "16Z": "Uint16" },
  ...{ w: "Int32", i: "BigInt64", f: "Float32", d: "Float64" },
};
const widthOf = (type: string) => (type === "w" ? 32 : 64);
const fit = (type: string, x: any): Value =>
  type === "d" || type === "f" ? x : BigInt.asIntN(widthOf(type), BigInt(x));

export class Interpreter {
  steps = 0;
  catches = 0;
  constructor(
    private procedures: Procedure[],
    private memory: any,
    /** The address of that. */
    private base: number,
  ) {}
  /** Its slots are from "free" on. */
  run(callee: number, variables: Value[], free: number): Value | typeof THROWN {
    const [{ lines, starts }, values] = [this.procedures[callee], [] as any[]];
    for (let at = 0; ;) {
      const { op, type, operands, x, to, number } = lines[at++];
      const args = operands.map(line => values[line.number]);
      const [a, b] = args;
      need(++this.steps < 20000 && op !== "Oops");
      if (op === "Const") values[number] = x;
      else if (op === "Get") values[number] = variables[x];
      else if (op === "Set") variables[x] = a;
      else if (op in OPERATIONS) values[number] = fit(type, OPERATIONS[op](a, b, widthOf(operands[0].type)));
      else if (op === "Select") values[number] = a ? b : args[2];
      else if (op === "Slot") values[number] = BigInt(this.base + (free += AREA) - AREA);
      else if (op === "Return") return a ?? 0n;
      else if (op === "Invoke") {
        const threw = (values[number] = x < 0 ? THROWN : this.run(x, args, free)) === THROWN;
        if (to) ((at = starts[to[+threw]]), (this.catches += +threw));
        else if (threw) return THROWN;
      } else if (to) at = starts[to[op === "Switch" ? x.indexOf(a) + 1 : op === "Branch" ? +!a : 0]];
      else if (op.startsWith("Load"))
        values[number] = fit(type, this.memory["get" + ACCESSES[op.slice(4) || type]](Number(a) + x - this.base, true));
      else if (op.startsWith("Store")) {
        const stored = (need(a === a), operands[0].type === "w" ? Number(a) : a);
        this.memory["set" + ACCESSES[op.slice(5) || operands[0].type]](Number(b) + x - this.base, stored, true);
      }
    }
  }
}
