// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Collected, Condition, Contents } from "./records-2.ts";
import type { DeclSection, Field } from "./records-2.ts";
import { FormsArm64Form, Gap, General, Global } from "./records-3.ts";
import { IntrinsicArm64Operand, Late, Link, MacrosMacro, Mem, Memory, Node } from "./records-4.ts";
import type { Meaning } from "./records-4.ts";
import { Op, OwnSection, OwnSymbol, Part, Presumed, Reach, RelocationKind, Scope } from "./records-5.ts";
import type { Offset } from "./records-5.ts";
import { Shift, Side } from "./records-6.ts";
import { Tuning, Var } from "./records-7.ts";
import { Vectors, Within, X64State } from "./records-8.ts";

/** An address and a value. */
export class Access implements Value {
  constructor(
    readonly m: Op,
    readonly v: Op,
  ) {}
}

export class Allowed {
  constructor(
    public registers: Wide,
    public memory: boolean,
    /** The letters that stand for constants. */
    readonly constants: Buf,
    /** The number or the name of an output. */
    public sameAs: Bytes | null,
    public condition: Bytes | null,
    public isWrittenEarly: boolean,
  ) {}
}

export const enum Arch {
  X64,
  Arm64,
}

export class Archive {
  constructor(
    readonly path: Buf,
    readonly bytes: Buf,
    readonly longNames: [usize, usize],
    /** By hash. Among equals, in the order of the file. */
    readonly index: Gc<ArchiveEntry[]>,
    readonly taken: Gc<usize[]>,
  ) {}
}

export class ArchiveEntry {
  constructor(
    public hash: u32,
    public name: [usize, usize],
    readonly member: usize,
  ) {}
}

export class ArchiveMember implements Value {
  constructor(
    readonly name: Bytes,
    readonly contents: [usize, usize],
  ) {}
}

export class Arg implements Value {
  constructor(
    public start: u32,
    public end: u32,
    public xstart: u32,
    public xend: u32,
    public state: u8,
  ) {}

  copy(): Arg {
    return new Arg(this.start, this.end, this.xstart, this.xend, this.state);
  }
}

export class Arm64 {
  constructor(
    public pc: usize,
    readonly code: Buf,
    /** Where `code` lies. */
    readonly origin: u32,
    /** The instructions that lead to a page, and to where. */
    readonly distances: Gc<[u32, u32][]>,
    readonly nodes: Gc<Node[]>,
    readonly vars: Gc<Var[]>,
    readonly scopes: Gc<Scope[]>,
    readonly extra: Gc<u32[]>,
    readonly alias: Gc<u32[]>,
    readonly link: Link,
    readonly tuning: Tuning,
    public free: u64,
    public pool: u64,
    public saved: u64,
    public side: Side,
    public framed: boolean,
    readonly movesSp: boolean,
    /** The stack only grows by a page at a time. */
    readonly probesStack: boolean,
    readonly describesFrames: boolean,
    public beginOfPrologue: u32,
    readonly tries: Gc<[u32, u32, u32, u32][]>,
    /** Of the registers that are put ahead of the arguments on the stack. */
    readonly bytesOfHome: i32,
    public reach: Reach,
    public live: boolean,
    public failed: boolean,
    public spill: i32,
    public spillMax: i32,
    readonly out: i32,
    public counter: u32,
    readonly func: u32,
    public s: Arm64Generator,
  ) {}
}

/** An address and a value. */
export class Arm64Access implements Value {
  constructor(
    readonly m: Mem,
    readonly v: u8,
  ) {}
}

/**
 * A register is a letter for its kind and one for its place: `d` bit 0, `n` 5, `a` 10, `m` 16, `+` none, for it follows the last one.
 *
 * General: `W`, `X`, `R` both of one width, `Z` any. With the stack pointer: `Y` like `X`, `S` like `R`. The width is bit 31, or `30`. `N` copies it to bit 22.
 * Scalar: `b`, `h`, `s`, `d`, `q`, `F` by the type in bit 22, `E` an element, `D` twice that.
 * Vector: `V`, and behind the dot `T` elements, `L` twice their size in 128 bits, `P` twice their size and half their number.
 * In brackets where the index goes. In braces the number of registers.
 *
 * The sizes of elements that there are, behind where they are told: `~` bit 22, `^` and `+` one bit there, `<` bit 10, `5` and `8` a single one from bit 16 or 19,
 * `@` and `%` as for loads, `-` nowhere. With `2` the name tells the half, and with `A` the order and the size.
 */
export class Arm64Form implements Value {
  constructor(
    readonly operands: Bytes,
    public bits: u32,
    public isUpper: boolean | null,
    public isWide: boolean | null,
  ) {}

  copy(): Arm64Form {
    return new Arm64Form(this.operands, this.bits, this.isUpper, this.isWide);
  }
}

/** What stays from one function to the next. */
export class Arm64Generator {
  constructor(
    public labels: Gc<u32[]>,
    public order: Gc<u64[]>,
    public jumps: Gc<[u32, u32][]>,
    public tables: Gc<[u32, u32, u32, u32, u32][]>,
    public addresses: Gc<[u32, u32][]>,
    public cold: Gc<[u32, u32][]>,
    public awaited: Gc<[u32, u32][]>,
    public exit: u32,
  ) {}

  moved(): Arm64Generator {
    return new Arm64Generator(this.labels, this.order, this.jumps, this.tables, this.addresses, this.cold, this.awaited, this.exit);
  }

  become(other: Arm64Generator): void {
    this.labels = other.labels;
    this.order = other.order;
    this.jumps = other.jumps;
    this.tables = other.tables;
    this.addresses = other.addresses;
    this.cold = other.cold;
    this.awaited = other.awaited;
    this.exit = other.exit;
  }
}

export class Arm64Shape {
  constructor(
    public first: IntrinsicArm64Operand,
    public last: IntrinsicArm64Operand,
    public token: Bytes,
    public width: u32,
    public widthForLane: u32,
    public count: u32,
    public isScalar: boolean,
  ) {}
}

export class Arm64State {
  constructor(
    /** By `.req`. */
    readonly aliases: Gc<[Buf, Buf][]>,
    public forms: FormsArm64Form,
  ) {}
}

/** Apple names it once, with the instruction. */
export const enum ArrangementKind {
  Implied,
  /** The number of elements, or zero, and the logarithm of their size. */
  Of,
}
export type Arrangement =
  { readonly kind: ArrangementKind.Implied } | { readonly kind: ArrangementKind.Of; readonly first: u8; readonly second: u8 };

export function equalsArrangement(x: Arrangement, y: Arrangement): boolean {
  switch (x.kind) {
    case ArrangementKind.Implied:
      return y.kind === ArrangementKind.Implied;
    case ArrangementKind.Of:
      return y.kind === ArrangementKind.Of && x.first === y.first && x.second === y.second;
  }
}

export const enum AsmArm64OperandKind {
  General,
  Scalar,
  Vectors,
  /** It may be a name that means something else in some places. */
  Value,
  Float,
  SystemRegister,
  Shift,
  Memory,
}
export type AsmArm64Operand =
  | { readonly kind: AsmArm64OperandKind.General; readonly value: General }
  | { readonly kind: AsmArm64OperandKind.Scalar; readonly number: u32; readonly log: u8 }
  | { readonly kind: AsmArm64OperandKind.Vectors; readonly value: Vectors }
  | { readonly kind: AsmArm64OperandKind.Value; readonly value: AsmValue; readonly condition: u32 | null; readonly control: u32 | null }
  | { readonly kind: AsmArm64OperandKind.Float; readonly value: raw64 }
  | { readonly kind: AsmArm64OperandKind.SystemRegister; readonly value: u32 }
  | { readonly kind: AsmArm64OperandKind.Shift; readonly value: Shift }
  | { readonly kind: AsmArm64OperandKind.Memory; readonly base: u32; readonly offset: Offset; readonly movesBase: boolean };

export function copyAsmArm64Operand(x: AsmArm64Operand): AsmArm64Operand {
  switch (x.kind) {
    case AsmArm64OperandKind.General:
      return { kind: AsmArm64OperandKind.General, value: x.value };
    case AsmArm64OperandKind.Scalar:
      return { kind: AsmArm64OperandKind.Scalar, number: x.number, log: x.log };
    case AsmArm64OperandKind.Vectors:
      return { kind: AsmArm64OperandKind.Vectors, value: x.value.copy() };
    case AsmArm64OperandKind.Value:
      return { kind: AsmArm64OperandKind.Value, value: x.value, condition: x.condition, control: x.control };
    case AsmArm64OperandKind.Float:
      return { kind: AsmArm64OperandKind.Float, value: x.value };
    case AsmArm64OperandKind.SystemRegister:
      return { kind: AsmArm64OperandKind.SystemRegister, value: x.value };
    case AsmArm64OperandKind.Shift:
      return { kind: AsmArm64OperandKind.Shift, value: x.value };
    case AsmArm64OperandKind.Memory:
      return { kind: AsmArm64OperandKind.Memory, base: x.base, offset: x.offset, movesBase: x.movesBase };
  }
}

export class AsmCode {
  constructor(
    readonly bytes: Bytes,
    public len: usize,
  ) {}
}

export const enum AsmPatternKind {
  NoOperation,
  Number,
}
export type AsmPattern =
  { readonly kind: AsmPatternKind.NoOperation } | { readonly kind: AsmPatternKind.Number; readonly value: u64; readonly size: u8 };

export class AsmPlace implements Value {
  constructor(
    readonly section: u32,
    /** How many of those of the section lie ahead. */
    readonly gaps: u32,
    /** Without them. */
    readonly offset: u32,
  ) {}

  withOffset(value: u32): AsmPlace {
    "use inline";
    return new AsmPlace(this.section, this.gaps, value);
  }
}

export class AsmSection {
  constructor(
    readonly name: Buf,
    readonly subsection: i16,
    /** The one with this name that came first. */
    readonly first: u32,
    readonly contents: Contents,
    /** `bytes` stays empty. */
    readonly holdsZeros: boolean,
    public group: Buf,
    public bytes: Buf,
    public zeros: u32,
    public align: u32,
    readonly gaps: Gc<Gap[]>,
    /** Within `first`. */
    public start: u64,
    /** For `ldr x0, =value`: the label, the value and the size. */
    public literals: Gc<[u32, AsmValue, u8][]>,
  ) {}
}

/** What all assembly in a translation unit shares. */
export class AsmShared {
  constructor(
    readonly macros: Gc<MacrosMacro[]>,
    public expansions: u32,
    public alternateMacros: boolean,
    readonly numbers: Gc<[Buf, i64][]>,
    public x64: X64State,
    public arm64: Arm64State,
  ) {}
}

export class AsmSymbol {
  constructor(
    public name: [u32, u32],
    public meaning: Meaning,
    public binding: Binding,
  ) {}
}

export class AsmText implements Value {
  constructor(public rest: Bytes) {}

  copy(): AsmText {
    return new AsmText(this.rest);
  }

  become(other: AsmText): void {
    this.rest = other.rest;
  }
}

/** `plus - minus + number`. The symbol 0 stands for none. */
export class AsmValue implements Value {
  constructor(
    readonly plus: u32,
    readonly minus: u32,
    readonly number: i64,
    readonly part: Part,
  ) {}

  withNumber(value: i64): AsmValue {
    "use inline";
    return new AsmValue(this.plus, this.minus, value, this.part);
  }
}

export class Assembled {
  constructor(
    readonly sections: Gc<OwnSection[]>,
    readonly symbols: Gc<OwnSymbol[]>,
    public libraries: Gc<Buf[]>,
    /** A name, and what it stands for unless it is defined. */
    public alternates: Gc<[Buf, Buf][]>,
    /** The index of a local symbol, and a symbol of the program that it defines as well. */
    readonly knownAs: Gc<[usize, u32][]>,
  ) {}
}

export class Assembler {
  constructor(
    public target: Arch,
    public shared: AsmShared,
    public within: Within,
    /** Of what is being read, or has failed, as the caller counts. */
    public origin: u32,
    public names: Buf,
    public symbols: Gc<AsmSymbol[]>,
    public table: Gc<u32[]>,
    /** The number, the last label that has it and the next one. */
    public numbered: Gc<[u32, u32, u32][]>,
    public declaredLocal: Gc<u32[]>,
    public sections: Gc<AsmSection[]>,
    public current: u32,
    public previous: u32,
    public pushed: Gc<[u32, u32][]>,
    public blanks: Gc<Blank[]>,
    public late: Gc<Late[]>,
    public conditions: Gc<Condition[]>,
    public collected: Collected | null,
    public libraries: Gc<Buf[]>,
    public alternates: Gc<[Buf, Buf][]>,
    public isInComment: boolean,
    public leavesMacro: boolean,
    public isOver: boolean,
    public isLaidOut: boolean,
    public levels: u32,
    public bytesExpanded: usize,
  ) {}

  moved(): Assembler {
    return new Assembler(
      this.target,
      this.shared,
      this.within,
      this.origin,
      this.names,
      this.symbols,
      this.table,
      this.numbered,
      this.declaredLocal,
      this.sections,
      this.current,
      this.previous,
      this.pushed,
      this.blanks,
      this.late,
      this.conditions,
      this.collected,
      this.libraries,
      this.alternates,
      this.isInComment,
      this.leavesMacro,
      this.isOver,
      this.isLaidOut,
      this.levels,
      this.bytesExpanded,
    );
  }

  become(other: Assembler): void {
    this.target = other.target;
    this.shared = other.shared;
    this.within = other.within;
    this.origin = other.origin;
    this.names = other.names;
    this.symbols = other.symbols;
    this.table = other.table;
    this.numbered = other.numbered;
    this.declaredLocal = other.declaredLocal;
    this.sections = other.sections;
    this.current = other.current;
    this.previous = other.previous;
    this.pushed = other.pushed;
    this.blanks = other.blanks;
    this.late = other.late;
    this.conditions = other.conditions;
    this.collected = other.collected;
    this.libraries = other.libraries;
    this.alternates = other.alternates;
    this.isInComment = other.isInComment;
    this.leavesMacro = other.leavesMacro;
    this.isOver = other.isOver;
    this.isLaidOut = other.isLaidOut;
    this.levels = other.levels;
    this.bytesExpanded = other.bytesExpanded;
  }
}

/** What an error points to. */
export const enum AtKind {
  Token,
  Previous,
  Macro,
  Text,
}
export type At =
  | { readonly kind: AtKind.Token }
  | { readonly kind: AtKind.Previous; readonly value: u64 }
  | { readonly kind: AtKind.Macro }
  | { readonly kind: AtKind.Text };

export class Attempt {
  constructor(
    public bits: u32,
    readonly operands: Gc<AsmArm64Operand[]>,
    public taken: usize,
    public bitsForWidth: u32,
    public isWide: boolean | null,
    public sizes: Bytes,
    public element: u8 | null,
    public isFull: boolean | null,
    public lastRegister: u32,
    public isLastWide: boolean,
    public bytesOfList: i64,
    public blank: [RelocationKind, AsmValue] | null,
    public isLate: boolean,
  ) {}
}

export class Attr implements Value {
  constructor(
    public fl: u32,
    public align: u32,
    public alias: u32,
    public cleanup: u32,
    public asmName: u32,
    public section: DeclSection | null,
    public mode: u8,
    /** In bytes, or in elements. */
    public sizeOfVector: u16,
    public target: u32,
    public priority: u16 | null,
    public more: u8,
  ) {}

  copy(): Attr {
    return new Attr(
      this.fl,
      this.align,
      this.alias,
      this.cleanup,
      this.asmName,
      this.section,
      this.mode,
      this.sizeOfVector,
      this.target,
      this.priority,
      this.more,
    );
  }
}

export const enum Binding {
  Local,
  Global,
  Weak,
}

export class Blank implements Value {
  constructor(
    readonly at: AsmPlace,
    readonly field: Field,
    readonly value: AsmValue,
    readonly origin: u32,
  ) {}
}

export class Body implements Value {
  constructor(
    readonly tu: u32,
    readonly sym: u32,
    readonly ty: u32,
    public p: usize,
    public toks: u32,
    public ntoks: u32,
    readonly file: u32,
    readonly dir: i32,
    readonly level: u32,
    readonly macros: u32,
    readonly syms: u32,
    readonly once: u32,
    readonly presumed: Presumed,
    readonly pack: u8,
    readonly packPushed: u32,
    public state: u8,
    public bytes: u32,
    /** For the baseline, and for the optimizing code generator. */
    public templates: [u32, u32],
    public statics: u32,
    /** Its number in `heads`, from 1 on. */
    public head: u32,
    /** Of an inline definition: the copy that its unit calls, for another may define the name differently. */
    public forCalls: u32,
    readonly counter: u32,
    public size: u32,
    public homes: [u32, u32],
    public hashOfVariables: u32,
    public labels: [u32, u32],
    public exit: u32,
    public flags: u32,
    /** By the back end. */
    public isRefused: boolean,
  ) {}

  copy(): Body {
    return new Body(
      this.tu,
      this.sym,
      this.ty,
      this.p,
      this.toks,
      this.ntoks,
      this.file,
      this.dir,
      this.level,
      this.macros,
      this.syms,
      this.once,
      this.presumed,
      this.pack,
      this.packPushed,
      this.state,
      this.bytes,
      this.templates,
      this.statics,
      this.head,
      this.forCalls,
      this.counter,
      this.size,
      this.homes,
      this.hashOfVariables,
      this.labels,
      this.exit,
      this.flags,
      this.isRefused,
    );
  }
}
