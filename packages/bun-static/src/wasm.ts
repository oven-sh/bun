// Compiles the WebAssembly modules that a program has in its source, if they import nothing and only compute with integers.

import {
  add,
  and,
  below,
  bitAnd,
  bitOr,
  bitXor,
  call,
  choose,
  constant,
  eq,
  goto,
  label,
  low,
  mul,
  ne,
  node,
  parameter,
  ret,
  sar,
  select,
  seq,
  set,
  shl,
  shr,
  signed,
  slot,
  sub,
  unlikely,
  unsigned,
  variable,
  when,
  type Code,
  type Kind,
  type Node,
  type Procedure,
} from "./lir";
import { bytesOf, lengthOf, load, native, place, store } from "./primitives";
import { RUNTIME } from "./runtime";
import { HIDDEN } from "./scope";
import type { ProgramText } from "./text";

interface Signature {
  params: Kind[];
  result?: Kind;
}
/** In the order of `TRAPS` in runtime/wasm.js. */
const [, UNREACHABLE, OUT_OF_BOUNDS, BY_ZERO, OVERFLOW, NO_ENTRY, WRONG_ENTRY, TOO_DEEP] = Array(8).keys();
/** The state of an instance is words of 64 bits: the trap, the arguments or the result, and the globals. */
const [FIRST_ARGUMENT, FIRST_GLOBAL] = [1, 17];
const MAX_BYTES = 1 << 18;
const CONTEXT = ["state", "base", "size"].map(name => parameter(name));
const [STATE, BASE, SIZE] = CONTEXT;
const wordAt = (state: Node, n: number, kind: Kind) => place(kind === "w" ? "i32" : "i64", state, 8 * n);
const narrowed = (x: Node, kind: Kind) => (kind === "w" ? low(x) : x);
const COMPARISONS =
  "Equal NotEqual LessThan Below GreaterThan Above LessEqual BelowEqual GreaterEqual AboveEqual".split(" ");
const ARITHMETIC = "Add Sub Mul Div UDiv Mod UMod BitAnd BitOr BitXor Shl SShr ZShr RotL RotR".split(" ");
/** The kind and the representation in memory, from opcode 0x28 on. */
const ACCESSES =
  "wi32 ii64 - - wi8 wu8 wi16 wu16 ii8 iu8 ii16 iu16 ii32 iu32 wi32 ii64 - - wu8 wu16 iu8 iu16 iu32".split(" ");

class Unsupported extends Error {}
function refuse(): never {
  throw new Unsupported();
}
function countOnes(x: Node): Code {
  const each = (byte: bigint) => byte * 0x0101010101010101n;
  return [
    set(x, sub(x, bitAnd(shr(x, 1), each(0x55n)))),
    set(x, add(bitAnd(x, each(0x33n)), bitAnd(shr(x, 2), each(0x33n)))),
    set(x, shr(mul(bitAnd(add(x, shr(x, 4)), each(0xfn)), each(1n)), x.kind === "w" ? 24 : 56)),
  ];
}

/** The engine has found the bytes valid. */
class Module {
  #at = 8;
  #types: Signature[] = [];
  #table: number[] = [];
  functions: Signature[] = [];
  globals: { kind: Kind; isMutable: boolean; value: bigint }[] = [];
  exports: { name: string; what: number; index: number }[] = [];
  pages = [0, 0];
  /** Where each goes, and where it starts and ends in the module. */
  segments: number[] = [];
  procedures: Procedure[] = [];

  constructor(
    readonly bytes: Buffer,
    readonly id: number,
  ) {
    while (this.#at < bytes.length) {
      const section = this.#count();
      const end = this.#count() + this.#at;
      if (section === 8) refuse();
      if (section && section !== 12) this.#list(n => this.#entry(section, n));
      this.#at = end;
    }
  }
  #integer(isSigned = true) {
    for (let value = 0n, width = 7; ; width += 7) {
      value |= BigInt(this.bytes[this.#at] & 127) << BigInt(width - 7);
      if (this.bytes[this.#at++] < 128) return isSigned ? BigInt.asIntN(width, value) : value;
    }
  }
  #count = () => Number(this.#integer(false));
  #list = <Item>(item: (n: number) => Item) => Array.from({ length: this.#count() }, (_, n) => item(n));
  #kind = (): Kind => (({ 0x7f: "w", 0x7e: "i" }) as const)[this.#count()] ?? refuse();
  #expect = (...allowed: number[]) => (allowed.includes(this.bytes[this.#at]) ? this.bytes[this.#at++] : refuse());
  #limits = () => (this.#expect(0, 1) ? [this.#count(), this.#count()] : [this.#count(), 65536]);
  #constant() {
    const value = (this.#expect(0x41, 0x42), this.#integer());
    return (this.#expect(0x0b), value);
  }
  #offset = () => (this.#expect(0), Number(this.#constant()) >>> 0);
  #entry(section: number, n: number): unknown {
    switch (section) {
      case 1: {
        const [, params, [result, more]] = [this.#expect(0x60), this.#list(this.#kind), this.#list(this.#kind)];
        return more || params.length > FIRST_GLOBAL - FIRST_ARGUMENT ? refuse() : this.#types.push({ params, result });
      }
      case 3:
        return this.functions.push(this.#types[this.#count()]);
      case 4:
        return (this.#expect(0x70), (n || (this.#table.length = this.#limits()[0]) > 4096) && refuse());
      case 5:
        return (n || (this.pages = this.#limits())[0] > 4096) && refuse();
      case 6:
        return this.globals.push({ kind: this.#kind(), isMutable: !!this.#expect(0, 1), value: this.#constant() });
      case 7: {
        const length = this.#count();
        const name = this.bytes.toString("utf8", this.#at, (this.#at += length));
        const [what, index] = [this.#expect(0, 2, 3), this.#count()];
        if (name === "__proto__" || name.includes("$") || name.includes(HIDDEN)) refuse();
        if (what === 3 && this.globals[index].kind !== "w") refuse();
        return this.exports.push({ name, what, index });
      }
      case 9: {
        const from = this.#offset();
        if (from > this.#table.length) refuse();
        return this.#list(n => (from + n < this.#table.length ? (this.#table[from + n] = this.#count()) : refuse()));
      }
      case 10:
        return (this.#count(), this.procedures.push(this.#procedure(n)));
      case 11: {
        const [to, length] = [this.#offset(), this.#count()];
        return to + length > this.pages[0] << 16 ? refuse() : this.segments.push(to, this.#at, (this.#at += length));
      }
    }
    refuse();
  }

  #procedure(index: number): Procedure {
    const { params, result } = this.functions[index];
    const given = params.map((kind, n) => parameter(`p${n}`, kind));
    const locals = [...params, ...this.#list(() => Array<Kind>(this.#count()).fill(this.#kind())).flat()].map(
      (kind, n) => variable(`l${n}`, kind),
    );
    const blocks = [{ name: "exit", height: 0, result, op: 2, isReached: true }];
    const stack: Kind[] = [];
    const traps = new Set<number>();
    let [isReached, calls] = [true, false];

    const at = (height: number, kind = stack[height]) => variable(`s${height}`, kind);
    const pop = () => at(stack.length - 1, stack.pop());
    const operands = (count: number) => Array.from({ length: count }, pop).reverse();
    const push = (x: Node) => set(at(stack.push(x.kind) - 1), x);
    const trap = (kind: number) => (traps.add(kind), goto(`trap${kind}`));
    const trapIf = (failed: Node, kind: number) => when(unlikely(failed), trap(kind));
    const checkRange = (from: Node, length: Node | number) =>
      trapIf(below(SIZE, add(unsigned(from), length)), OUT_OF_BOUNDS);
    const branch = (depth: number): Code => {
      const { name, height, result, op } = blocks.at(-1 - depth)!;
      return [result && op !== 3 && set(at(height, result), at(stack.length - 1)), goto(name)];
    };
    const invoke = ({ params, result }: Signature, choice: (to: (index: number) => Node) => Code): Code => {
      const [args, into] = [operands(params.length), result && at(stack.push(result) - 1)];
      calls = true;
      return [
        choice(index => call(`wasm${this.id}_${index}`, [...CONTEXT, ...args], into)),
        when(unlikely(ne(load(wordAt(STATE, 0, "w")), 0)), goto("trapped")),
      ];
    };
    const last = (code: Code) => ((isReached = false), code);

    const numeric = (op: number): Code => {
      if (op === 0x45 || op === 0x50) return push(eq(pop(), 0));
      if (op < 0x5b) return push(node(COMPARISONS[(op - 0x46) % 11], "w", operands(2)));
      const [b, pushed] = [pop(), code.at(-1) as Node | undefined];
      const width = b.kind === "w" ? 32 : 64;
      const extend = (bits: number) => push(sar(shl(b, width - bits), width - bits));
      if (op >= 0xc0) return extend([8, 16, 8, 16, 32][op - 0xc0]);
      if (op >= 0xa7) return push(op === 0xa7 ? low(b) : op === 0xac ? signed(b) : unsigned(b));
      const which = (op - 0x67) % 18;
      if (which === 0) return push(node("Clz", b.kind, [b]));
      if (which < 3) return [push(which === 1 ? bitAnd(bitXor(b, -1), sub(b, 1)) : b), countOnes(b)];
      const [a, name] = [pop(), ARITHMETIC[which - 3]];
      if (name.startsWith("Rot")) {
        // The back end only rotates to the right, by a constant.
        const known =
          pushed?.op === "set" && pushed.args[0] === b && pushed.args[1].op === "Const" ? pushed.args[1].x : 0n;
        const fixed = Number(BigInt.asUintN(6, name === "RotL" ? -known : known)) % width;
        const [by, back] = [low(b), sub(constant("w", 0), low(b))].map(n => bitAnd(n, width - 1));
        return push(
          fixed
            ? node("RotR", a.kind, [a, constant("w", fixed)])
            : name === "RotL"
              ? bitOr(shl(a, by), shr(a, back))
              : bitOr(shr(a, by), shl(a, back)),
        );
      }
      const made = node(name, a.kind, [a, /Sh/.test(name) ? bitAnd(low(b), width - 1) : b]);
      return [
        /Div|Mod/.test(name) && trapIf(eq(b, 0), BY_ZERO),
        name === "Div" && trapIf(and(eq(b, -1), eq(a, 1n << BigInt(width - 1))), OVERFLOW),
        push(name === "Mod" ? choose(ne(b, -1), made, 0) : made),
      ];
    };
    /** Reads the operands of an instruction, and returns what translates it. */
    const instruction = (op: number): (() => Code) => {
      if (
        (op >= 0x45 && op < 0x5b) ||
        (op >= 0x67 && op < 0x8b) ||
        (op >= 0xc0 && op < 0xc5) ||
        [0xa7, 0xac, 0xad].includes(op)
      )
        return () => numeric(op);
      if (ACCESSES[op - 0x28]?.length > 1) {
        const [kind, rep] = [ACCESSES[op - 0x28][0] as Kind, ACCESSES[op - 0x28].slice(1)];
        const offset = (this.#expect(0, 1, 2, 3), this.#count());
        return () => {
          const [address, value] = operands(op < 0x36 ? 1 : 2);
          // No memory is as large as an offset that does not fit.
          const where = place(rep, add(BASE, unsigned(address)), offset % 2 ** 30);
          return [
            checkRange(address, offset + +rep.slice(1) / 8),
            value ? store(where, value) : push(narrowed(load(where), kind)),
          ];
        };
      }
      if (op === 0x41 || op === 0x42) return push.bind(null, constant(op === 0x41 ? "w" : "i", this.#integer()));
      const targets = op === 0x0e ? this.#list(this.#count) : [];
      const x = [0x0c, 0x0d, 0x0e, 0x10, 0x11, 0x20, 0x21, 0x22, 0x23, 0x24, 0x3f, 0xfc].includes(op)
        ? this.#count()
        : 0;
      const global = () => wordAt(STATE, FIRST_GLOBAL + x, this.globals[x].kind);
      switch (op) {
        case 0x00:
          return () => last(trap(UNREACHABLE));
        case 0x01:
          return () => undefined;
        case 0x0c:
          return () => last(branch(x));
        case 0x0d:
          return () => when(ne(pop(), 0), branch(x));
        case 0x0e:
          return () =>
            last(
              select(
                pop(),
                [...Map.groupBy(targets.keys(), n => targets[n])].map(([depth, cases]) => [branch(depth), cases]),
                branch(x),
              ),
            );
        case 0x0f:
          return () => last(branch(blocks.length - 1));
        case 0x10:
          return () => invoke(this.functions[x], to => to(x));
        case 0x11:
          this.#count();
          return (entry = pop()) =>
            invoke(this.#types[x], to =>
              select(
                entry,
                this.#table.flatMap((f, n): [Code, number[]][] =>
                  Bun.deepEquals(this.functions[f], this.#types[x]) ? [[to(f), [n]]] : [],
                ),
                when(below(entry, this.#table.length), trap(WRONG_ENTRY), trap(NO_ENTRY)),
              ),
            );
        case 0x1a:
          return () => void pop();
        case 0x1b:
          return ([a, b, test] = operands(3)) => push(choose(ne(test, 0), a, b));
        case 0x20:
          return () => push(locals[x]);
        case 0x21:
          return () => set(locals[x], pop());
        case 0x22:
          return () => set(locals[x], at(stack.length - 1));
        case 0x23:
          return () => push(narrowed(load(global()), this.globals[x].kind));
        case 0x24:
          return () => store(global(), pop());
        case 0x3f:
          return () => push(low(shr(SIZE, 16)));
      }
      const copies = x === 10;
      if (op !== 0xfc || (!copies && x !== 11) || this.#count() || (copies && this.#count())) refuse();
      return ([to, from, length] = operands(3)) => [
        checkRange(to, unsigned(length)),
        copies && checkRange(from, unsigned(length)),
        native(copies ? "bytes_move_within" : "wasm_fill", BASE, ...[to, from, length].map(unsigned)),
      ];
    };

    const code: Code[] = locals.map((v, n) => set(v, given[n] ?? 0));
    while (blocks.length) {
      const [op, name, block] = [this.bytes[this.#at++], `L${this.#at}`, blocks.at(-1)!];
      if (op >= 2 && op <= 4) {
        code.push(op === 3 && label(name), op === 4 && isReached && when(eq(pop(), 0), goto(`else${name}`)));
        blocks.push({
          name,
          height: stack.length,
          result: this.bytes[this.#at] === 0x40 ? void this.#at++ : this.#kind(),
          op,
          isReached,
        });
      } else if (op === 0x05 || op === 0x0b) {
        code.push(
          op === 0x05 && goto(block.name),
          block.op === 4 && label(`else${block.name}`),
          op === 0x0b && block.op !== 3 && label(block.name),
        );
        [stack.length, isReached, block.op] = [block.height, block.isReached, 2];
        if (op === 0x0b && blocks.pop()!.result) stack.push(block.result!);
      } else {
        const translate = instruction(op);
        if (isReached) code.push(translate());
      }
    }
    const body = seq(
      calls && trapIf(below(slot("top", 4), RUNTIME.STACK_BOTTOM + (4 << 20)), TOO_DEEP),
      code,
      ret(result && at(0)),
      [...traps].map(kind => [label(`trap${kind}`), store(wordAt(STATE, 0, "w"), kind), goto("trapped")]),
      label("trapped"),
      ret(result && constant(result, 0)),
    );
    return { name: `wasm${this.id}_${index}`, params: [...CONTEXT, ...given], body };
  }
}

export class EmbeddedModules {
  #modules: Module[] = [];
  #entries: [Module, number][] = [];
  /** For the prelude, behind runtime/wasm.js. It is empty if the engine is to run all modules. */
  source = "";

  constructor(program: ProgramText) {
    // The engine would not take a static module or memory for one.
    if (
      !program.has("WebAssembly.") ||
      program.has(
        /WebAssembly(\[|\.(?!(Module|Instance)\(|(compile|instantiate)\b))|[^=]= WebAssembly[,;]|postMessage|workerData|structuredClone|wasi"/,
      )
    )
      return;
    try {
      for (const text of program.all(/AGFzbQEAAA[\w+/]+|(?<=\[\s*)0,\s*97,\s*115,\s*109,[\s\d,]+(?=\])/g)) {
        const bytes = text[0] === "A" ? Buffer.from(text, "base64") : Buffer.from(text.match(/\d+/g)!.map(Number));
        if (bytes.length > MAX_BYTES || !WebAssembly.validate(bytes)) refuse();
        this.#modules.push(new Module(bytes, this.#modules.length));
      }
    } catch (error) {
      if (error instanceof Unsupported) return;
      throw error;
    }
    this.source = this.#modules.map(m => this.#describe(m)).join("");
  }
  #describe(m: Module) {
    const exported = (what: number, index: number) => {
      if (what === 2) return "new Memory(state)";
      if (what === 3) return `new Global(state.words, ${2 * (FIRST_GLOBAL + index)}, ${m.globals[index].isMutable})`;
      const { params, result } = m.functions[index];
      const where = (n: number) => 2 * (FIRST_ARGUMENT + n);
      return `(${params.map((_, n) => `p${n}`)}) => {
        ${params.map((kind, n) => `const a${n} = ${kind === "w" ? `+p${n}` : `toBigInt(p${n})`};`).join("")}
        const { words } = state;
        ${params.map((kind, n) => (kind === "w" ? `words[${where(n)}] = a${n};` : `writeLong(words, ${where(n)}, a${n});`)).join("")}
        run(${this.#entries.push([m, index]) - 1}, state);
        return ${!result ? "" : result === "w" ? `words[${where(0)}] | 0` : `readLong(words, ${where(0)})`};
      }`;
    };
    const made = new Map(m.exports.map(e => [`e${e.what}_${e.index}`, e]));
    const words = new Int32Array(
      new BigInt64Array([...Array(FIRST_GLOBAL).fill(0n), ...m.globals.map(g => g.value)]).buffer,
    );
    return `embed("${m.bytes.toString("base64")}", [${words}], ${m.pages}, [${m.segments}], state => {
      ${[...made].map(([name, e]) => `const ${name} = ${exported(e.what, e.index)};`).join("\n")}
      return { __proto__: null, ${m.exports.map(e => `${JSON.stringify(e.name)}: e${e.what}_${e.index}`)} };
    });\n`;
  }
  /** The last is `$c_wasm_run`. */
  procedures(): Procedure[] {
    if (!this.source) return [];
    const params = ["entry", "words", "memory"].map(name => parameter(name));
    const context = [bytesOf(params[1]), bytesOf(params[2]), lengthOf(params[2])];
    const cases = this.#entries.map(([m, index], n): [Code, number[]] => {
      const { params, result } = m.functions[index];
      const args = params.map((kind, n) => narrowed(load(wordAt(context[0], FIRST_ARGUMENT + n, kind)), kind));
      const into = result && variable("result", result);
      return [
        [
          call(`wasm${m.id}_${index}`, [...context, ...args], into),
          into && store(wordAt(context[0], FIRST_ARGUMENT, result), into),
        ],
        [n],
      ];
    });
    return [
      ...this.#modules.flatMap(m => m.procedures),
      { name: "wasm_run", params, body: seq(select(low(params[0]), cases), ret()), inline: false },
    ];
  }
}
