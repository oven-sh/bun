// The lines of a function as terms in SSA form, and the paths that lead to each. For audit.ts.

import { FUNCTIONS } from "../runtime";

/** Two operations without effects on the same operands are the same term. */
export interface Term {
  id: number;
  /** That of its line, or "Link", "Parameter", "Phi" or "Unset". */
  op: string;
  args: Term[];
  /** The text of a constant, or an offset, a size or a callee. */
  x: string;
  /** It has 32 bits. */
  isWord: boolean;
  /** Of a load or a store of a float or a double, "f" or "d". */
  float?: string;
  /** Where one that is no such operation gets its value. */
  block?: Block;
  line: number;
}
export interface Edge {
  from: Block;
  /** The line of its condition, or 0. */
  test: number;
  outcome: boolean;
}
export interface Block {
  /** In reverse postorder, from 1. It is 0 if nothing leads there. */
  order: number;
  start: number;
  end: number;
  edges: Edge[];
  next: Block[];
  /** By variable, the line of the last value that it gets, and what it has at first. */
  sets?: Map<number, number>;
  phis?: Map<number, Term>;
}
/** What has to be shown of some terms. "doubts" has a bit for each way in which that may be wrong. */
export interface Goal {
  /** The doubts that are left if the test has had this outcome. */
  after(test: Term, outcome: boolean, terms: Term[], edge: Edge): number;
  /** Those that the terms leave by themselves, after these lines. */
  alone?(terms: Term[], from: number, to: number): number;
  /** Whether these lines settle the matter, going backwards. */
  across?(from: number, to: number, terms: Term[]): boolean | undefined;
}
type Test = [test: Term, outcome: boolean];

const GIVES_WORD = /^(Trunc|Load8|Load16|Equal|NotEqual|Below|Above|Less|Greater)/;
const KEEPS_WIDTH = /^(Add|Sub|Mul|Neg|Clz|Bit(And|Or|Xor)|Shl|[SZ]Shr)$/;
/** How many tests of phis a path remembers, and how many steps a proof may take for each block. */
const [MAX_PENDING, STEPS] = [3, 40];

/** These only count or test what the program does. */
const OBSERVERS = ["part_count_block", "part_expect"].map(name => [...FUNCTIONS.keys()].indexOf(name) + 1);
const MAY_WRITE = new RegExp(`^(Store|Invoke(?! i (${OBSERVERS.join("|")}) ))`);

export class Terms {
  /** By line. */
  blockOf: Block[] = [];
  #terms: Term[] = [];
  #pure = new Map<string, Term>();
  /** For a Get, the line that its own block has set the variable to. */
  #local: number[] = [];
  #unfinished: [Term, variable: number][] = [];
  #count = 0;
  #size = 0;

  constructor(
    public lines: string[],
    private nameOfLink: (spelling: string) => string,
  ) {
    const blocks: Block[] = [];
    const at = (label: string) => (blocks[Math.abs(+label)] ??= { order: 0, start: 0, end: 0, edges: [], next: [] });
    let block!: Block;
    const join = (label: string, test = 0, outcome = true) =>
      +label && (at(label).edges.push({ from: block, test, outcome }), block.next.push(at(label)));
    lines.forEach((line, n) => {
      if (/^(Block|Set|Get|Jump|Branch|Switch|Invoke) /.test(line)) {
        const [op, a, b, ...rest] = line.split(" ");
        if (op === "Block") (block = at(a)).start = n;
        else if (op === "Set") (block.sets ??= new Map()).set(+b, +a);
        else if (op === "Get") this.#local[n] = block.sets?.get(+b) ?? 0;
        else if (op === "Jump") join(a);
        else if (op === "Branch") (join(b, +a), join(rest[0], +a, false));
        else if (op === "Switch") [b, ...rest].forEach((label, k) => k & 1 || join(label));
        else (join(rest[1]), join(rest[2]));
      }
      (this.blockOf[n] = block).end = n + 1;
    });
    const order: Block[] = [];
    for (const path = [blocks[0]]; path.length;) {
      const next = path.at(-1)!.next.pop();
      if (!next) order.push(path.pop()!);
      else if (!next.order++) path.push(next);
    }
    for (const b of order.reverse()) b.order = ++this.#size;
    for (const b of order) b.edges = b.edges.filter(edge => edge.from.order);
  }

  #make(op: string, args: Term[], x: string, isWord: boolean, line = -1): Term {
    return { id: this.#count++, op, args, x, isWord, block: this.blockOf[line], line };
  }
  pure(op: string, args: Term[], x = "", isWord = GIVES_WORD.test(op) || (KEEPS_WIDTH.test(op) && args[0].isWord)) {
    const key = `${op} ${x} ${isWord} ${args[0]?.id} ${args[1]?.id} ${args[2]?.id}`;
    return this.#pure.getOrInsertComputed(key, () => this.#make(op, args, x, isWord));
  }
  /** The line or the phi that a value comes from, through any variables. */
  #source(line: number): Term | number {
    while (this.#local[line]) line = this.#local[line];
    if (this.#local[line] === undefined) return line;
    const [, kind, variable] = this.lines[line].split(" ");
    return this.#atStart(this.blockOf[line], +variable, kind === "w");
  }
  #atEnd(block: Block, variable: number, isWord: boolean) {
    const line = block.sets?.get(variable);
    return line ? this.#source(line) : this.#atStart(block, variable, isWord);
  }
  #atStart(block: Block, variable: number, isWord: boolean): Term | number {
    while (block.edges.length === 1)
      if ((block = block.edges[0].from).sets?.has(variable)) return this.#atEnd(block, variable, isWord);
    if (!block.start) return this.pure(variable < 6 ? "Parameter" : "Unset", [], `${variable}`);
    return (block.phis ??= new Map()).getOrInsertComputed(variable, () => {
      const phi = this.#make("Phi", [], "", isWord, block.start);
      return (this.#unfinished.push([phi, variable]), phi);
    });
  }
  #inputs = new Map<Term, (Term | number)[]>();
  #same = new Map<Term | number, Term | number>();
  #find(source: Term | number) {
    let last = source;
    for (let next; (next = this.#same.get(last)) !== undefined;) last = next;
    return (last !== source && this.#same.set(source, last), last);
  }
  /** A phi whose inputs all come from one place, directly or through other phis, is no phi. */
  #finishPhis() {
    const phis: Term[] = [];
    for (let entry; (entry = this.#unfinished.pop());) {
      const [phi, variable] = entry;
      phis.push(phi);
      this.#inputs.set(
        phi,
        phi.block!.edges.map(({ from }) => this.#atEnd(from, variable, phi.isWord)),
      );
    }
    phis.sort((a, b) => a.block!.order - b.block!.order);
    for (let changed = true; changed && !(changed = false);)
      for (const phi of phis) {
        if (this.#same.has(phi)) continue;
        const others = this.#inputs
          .get(phi)!
          .map(input => this.#find(input))
          .filter(input => input !== phi);
        if (others.every(input => input === others[0])) changed = !!this.#same.set(phi, others[0]);
      }
  }
  #termOf(source: Term | number): Term {
    if (this.#unfinished.length) this.#finishPhis();
    return typeof (source = this.#find(source)) === "number" ? this.at(source) : source;
  }
  inputsOf(phi: Term) {
    return phi.args.length ? phi.args : (phi.args = this.#inputs.get(phi)!.map(source => this.#termOf(source)));
  }
  at(line: number): Term {
    if (this.#terms[line]) return this.#terms[line];
    const [op, ...words] = this.lines[line].trimEnd().split(" ");
    const all = (from: number, to?: number) =>
      words.slice(from, to).map(word => (word === "-" ? this.pure("Garbage", []) : this.at(+word)));
    const parse = () => {
      if (op === "Get") return this.#termOf(this.#source(line));
      if (op === "Const" && words[1][0] === "@") return this.pure("Link", [], this.nameOfLink(words[1]));
      if (op === "Const") return this.pure(words[0] === "d" ? "Double" : op, [], words[1], words[0] === "w");
      if (op === "Slot") return this.#make(op, [], words[0], false, line);
      if (op === "Invoke") return this.#make(op, all(5), words[1], false, line);
      // The audit sees a word of words.ts as if it were its address.
      if (/^Load[A-Z]/.test(op)) return this.pure("ZExt32", [this.#make("Load", all(0, 1), words[1], true, line)]);
      if (/^Store[A-Z]/.test(op))
        return this.#make("Store", [this.at(+words[1]), this.pure("Trunc", all(0, 1))], words[2], true, line);
      const earlier = op === "Load" && words[0] === "i" && this.#earlierLoad(line, all(1, 2)[0]);
      if (earlier) return this.at(earlier);
      if (op.startsWith("Load"))
        return this.#make(op, all(-3, -2), words.at(-2)!, op !== "Load" || words[0] === "w", line);
      if (op.startsWith("Store")) return this.#make(op, all(0, 2).reverse(), words[2], this.at(+words[0]).isWord, line);
      return this.pure(op, all(0));
    };
    const term = (this.#terms[line] = parse());
    if (op === "Load" || op === "Store") term.float = this.#floatAt(op === "Load" ? line : +words[0]);
    return term;
  }
  /** A coroutine loads a register from its first operand in each block. It finds the same as long as nothing writes. */
  #earlierLoad(line: number, base: Term) {
    if (base.op !== "Parameter" || base.x !== "0") return;
    for (let [block, n] = [this.blockOf[line], line - 1]; !MAY_WRITE.test(this.lines[n]); n--) {
      if (this.lines[n] === this.lines[line]) return n;
      if (n > block.start) continue;
      if (block.edges.length !== 1) return;
      n = (block = block.edges[0].from).end;
    }
  }
  #floatAt(line: number): string | undefined {
    const [op, first] = this.lines[line].split(" ");
    if (op === "DoubleToFloat") return "f";
    if (op === "IToD" || op === "FloatToDouble") return "d";
    if (op === "BitwiseCast") return this.#floatAt(+first) ? undefined : "d";
    if (/^(Add|Sub|Mul|Div|Floor|Ceil|FTrunc|Abs|Sqrt|FMin|FMax)$/.test(op)) return this.#floatAt(+first);
    return first === "d" || first === "f" ? first : undefined;
  }

  /** What a term was before control took that edge into the block, unless the block makes it. */
  #before(term: Term, block: Block, edge: number): Term | undefined {
    if (term.block) return term.block !== block ? term : term.op === "Phi" ? this.inputsOf(term)[edge] : undefined;
    const args = term.args.map(arg => this.#before(arg, block, edge)!);
    if (args.every((arg, n) => arg === term.args[n])) return term;
    return args.every(Boolean) ? this.pure(term.op, args, term.x) : undefined;
  }
  /** Whether it tests a flag, whose value says which way control has come. */
  #tellsPath(term: Term): boolean {
    if (term.op === "Phi")
      return term.isWord || this.inputsOf(term).some(({ op }) => op === "Const" || op === "ZExt32");
    return !term.block && term.args.some(arg => this.#tellsPath(arg));
  }
  /** Goes back along each path from the line until no doubt is left. A loop holds by induction. */
  proves(line: number, terms: Term[], doubts: number, goal: Goal) {
    const work: [Block, number, Term[], number, Test[]][] = [[this.blockOf[line], line, terms, doubts, []]];
    const seen = new Map<string, number>();
    for (let steps = STEPS * this.#size; work.length;) {
      let [block, end, terms, doubts, pending] = work.pop()!;
      if (!(doubts &= goal.alone?.(terms, block.start, end) ?? -1)) continue;
      const verdict = goal.across?.(block.start, end, terms);
      if (verdict) continue;
      if (verdict === false || !block.start || !steps--) return false;
      for (const [n, edge] of block.edges.entries()) {
        const before = terms.map(term => this.#before(term, block, n)!);
        if (!before.every(Boolean)) return false;
        let tests = pending
          .map(([test, outcome]): Test => [this.#before(test, block, n)!, outcome])
          .filter(([test]) => test);
        if (edge.test) tests.push([this.at(edge.test), edge.outcome]);
        tests = tests.flatMap(simplified);
        const left = tests.reduce(
          (left, [test, outcome]) =>
            left && valueOf(test) !== BigInt(!outcome) ? left & goal.after(test, outcome, before, edge) : 0,
          doubts,
        );
        if (!left) continue;
        tests =
          edge.from.order < block.order ? tests.filter(([test]) => this.#tellsPath(test)).slice(-MAX_PENDING) : [];
        const key = `${edge.from.order} ${before.map(term => term.id)} ${tests.map(([test, outcome]) => 2 * test.id + +outcome)}`;
        const known = seen.get(key) ?? 0;
        if (left & ~known)
          (seen.set(key, left | known), work.push([edge.from, edge.from.end, before, left & ~known, tests]));
      }
    }
    return true;
  }
}

const isFlag = (term: Term) => GIVES_WORD.test(term.op) && !/^(Trunc|Load)/.test(term.op);
/** Without negations and conjunctions. */
function simplified([test, outcome]: Test): Test[] {
  const [{ op }, [a, b]] = [test, test.args];
  if ((op === "Equal" || op === "NotEqual") && b.op === "Const" && b.x === "0" && b.isWord)
    return simplified([a, outcome === (op === "NotEqual")]);
  if (op === (outcome ? "BitAnd" : "BitOr") && (!outcome || (isFlag(a) && isFlag(b))))
    return [a, b].flatMap(part => simplified([part, outcome]));
  return [[test, outcome]];
}

const DOUBLE = new Float64Array(1);
const BITS = new BigUint64Array(DOUBLE.buffer);
export type Known = bigint | number | undefined;
/** An integer has no sign here. "given" has the values of other terms than constants and operations. */
export function valueOf(term: Term, given?: (term: Term) => Known): Known {
  const [{ op, args }, known] = [term, given?.(term)];
  if (known !== undefined || term.block) return known;
  const wrap = (n: bigint) => BigInt.asUintN(term.isWord ? 32 : 64, n);
  if (op === "Const") return wrap(BigInt(term.x));
  const [a, b]: any[] = args.map(arg => valueOf(arg, given));
  if ((a !== a || b !== b) && isFlag(term)) return BigInt(op === "NotEqual");
  if (typeof a !== "bigint" || (args.length > 1 && typeof b !== "bigint")) return;
  const width = args[0].isWord ? 32 : 64;
  const signed = (n: bigint) => BigInt.asIntN(width, n);
  // prettier-ignore
  switch (op) {
    case "Trunc": case "ZExt32": return wrap(a);
    case "SExt32": return wrap(signed(a));
    case "BitwiseCast": return (BITS[0] = a), DOUBLE[0];
    case "Add": return wrap(a + b);
    case "Sub": return wrap(a - b);
    case "BitAnd": return a & b;
    case "BitOr": return a | b;
    case "BitXor": return a ^ b;
    case "Shl": return wrap(a << b % BigInt(width));
    case "ZShr": return a >> b % BigInt(width);
    case "Equal": return BigInt(a === b);
    case "NotEqual": return BigInt(a !== b);
    case "Below": return BigInt(a < b);
    case "BelowEqual": return BigInt(a <= b);
    case "Above": return BigInt(a > b);
    case "AboveEqual": return BigInt(a >= b);
    case "LessThan": return BigInt(signed(a) < signed(b));
    case "LessEqual": return BigInt(signed(a) <= signed(b));
    case "GreaterThan": return BigInt(signed(a) > signed(b));
    case "GreaterEqual": return BigInt(signed(a) >= signed(b));
  }
}
