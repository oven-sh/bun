// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Archive, AsmValue, Assembler } from "./records.ts";
import type { AsmPattern } from "./records.ts";
import { General } from "./records-3.ts";
import { Interface, Manner, Mask, Notes } from "./records-4.ts";
import type { MacrosBlock } from "./records-4.ts";
import { Parameter, RelocationKind } from "./records-5.ts";
import { Signature, Template } from "./records-6.ts";
import { Tu } from "./records-7.ts";

/** Where an operand lies. */
export class Bound implements Value {
  constructor(
    readonly kind: u8,
    readonly ty: u8,
    /** Or the base. */
    readonly register: u8,
    readonly index: u8,
    /** The logarithm, and one more. Zero if there is no index. */
    readonly scale: u8,
    readonly value: i64,
  ) {}

  equals(other: Bound): boolean {
    return (
      this.kind === other.kind &&
      this.ty === other.ty &&
      this.register === other.register &&
      this.index === other.index &&
      this.scale === other.scale &&
      this.value === other.value
    );
  }

  withKind(value: u8): Bound {
    "use inline";
    return new Bound(value, this.ty, this.register, this.index, this.scale, this.value);
  }

  withValue(value: i64): Bound {
    "use inline";
    return new Bound(this.kind, this.ty, this.register, this.index, this.scale, value);
  }

  withRegister(value: u8): Bound {
    "use inline";
    return new Bound(this.kind, this.ty, value, this.index, this.scale, this.value);
  }

  withTy(value: u8): Bound {
    "use inline";
    return new Bound(this.kind, value, this.register, this.index, this.scale, this.value);
  }
}

/** Unsigned numbers of 128 bits have been moved to where they keep their order. */
export class Case implements Value {
  constructor(
    readonly lo: Wide,
    readonly hi: Wide,
    readonly label: u32,
  ) {}
}

export const enum Class {
  General,
  /** `ah`, `ch`, `dh` and `bh` */
  High,
  Vector,
  Mmx,
  Mask,
  Tile,
  X87,
  Segment,
  Control,
  Debug,
  InstructionPointer,
}

export class Cloner implements Value {
  constructor(
    readonly t: Template,
    readonly map: u32,
    readonly var0: u32,
    readonly label0: u32,
    readonly seen: u32,
    readonly assigned: u32,
  ) {}
}

/** Lines that wait for the end of their block. */
export class Collected {
  constructor(
    readonly block: MacrosBlock,
    readonly head: Buf,
    readonly body: Buf,
    public depth: u32,
  ) {}
}

/**
 * A program, and what it takes to go on compiling it while it runs.
 *
 * `stack_limit` is the address below which the stack is not to grow while C is parsed. Three times as much has to lie below it as above.
 */
export class Compiler {
  constructor(
    readonly tu: Tu,
    public interface_: Interface,
  ) {}
}

export class Condition implements Value {
  constructor(
    readonly isOn: boolean,
    /** Or nothing of it is to be. */
    readonly hasBeenOn: boolean,
  ) {}
}

export class ConstraintRegisters implements Value {
  constructor(
    /** The best first. */
    readonly order: Gc<[u8, u8][]>,
    /** The code around the statement leaves them alone if it is told to. */
    readonly ofVariables: Wide,
    readonly stackPointer: u8,
    readonly framePointer: u8,
    /** By the count of the code generator. */
    readonly firstVector: u8,
  ) {}
}

export const enum Contents {
  Ignored,
  Code,
  Constants,
  Data,
  /** `RUNTIME_FUNCTION`s */
  Functions,
  /** `.eh_frame` */
  Frames,
  ForEachThread,
}

export const enum Convention {
  SystemV,
  Aapcs,
  AppleArm64,
  WindowsX64,
  WindowsArm64,
}

export class Ctx implements Value {
  constructor(
    public cp: u32,
    readonly ce: u32,
    readonly mac: u32,
    /** What lies in `toks` from here on is not needed once it has been read. */
    readonly spent: u32,
  ) {}

  copy(): Ctx {
    return new Ctx(this.cp, this.ce, this.mac, this.spent);
  }
}

/** What is known of a variable whose address is taken. */
export class Cut implements Value {
  constructor(
    readonly var_: u32,
    public edges: Wide,
    public inner: Wide,
    public floats: Wide,
    public ints: Wide,
    public signed: Wide,
    public halves: Wide,
    public vectors: [Wide, Wide, Wide],
    public brought: u8,
    readonly shift: u32,
    public isAskew: boolean,
    public bad: boolean,
    public copied: boolean,
    public first: u32,
    public count: u32,
  ) {}

  copy(): Cut {
    return new Cut(
      this.var_,
      this.edges,
      this.inner,
      this.floats,
      this.ints,
      this.signed,
      this.halves,
      this.vectors,
      this.brought,
      this.shift,
      this.isAskew,
      this.bad,
      this.copied,
      this.first,
      this.count,
    );
  }
}

export const enum DeclOpKind {
  Pointer,
  /** It has its place in structures, and is no more than a number. */
  PointerOf32Bits,
  Block,
  Array,
  VariableArray,
  Function,
}
export type DeclOp =
  | { readonly kind: DeclOpKind.Pointer; readonly qualifiers: u32 }
  | { readonly kind: DeclOpKind.PointerOf32Bits }
  | { readonly kind: DeclOpKind.Block; readonly qualifiers: u32 }
  | { readonly kind: DeclOpKind.Array; readonly len: i64 }
  | { readonly kind: DeclOpKind.VariableArray; readonly len: u32; readonly known: i64 | null }
  | { readonly kind: DeclOpKind.Function; readonly value: u32 };

/** Only those make a difference in which the system finds functions to call, or the program what it has put there. */
export const enum DeclSectionKind {
  Other,
  OfConstructors,
  OfDestructors,
  OfCallbacksForThreads,
  OfSet,
}
export type DeclSection =
  | { readonly kind: DeclSectionKind.Other }
  | { readonly kind: DeclSectionKind.OfConstructors; readonly value: u16 }
  | { readonly kind: DeclSectionKind.OfDestructors; readonly value: u16 }
  | { readonly kind: DeclSectionKind.OfCallbacksForThreads; readonly value: u16 }
  | { readonly kind: DeclSectionKind.OfSet; readonly value: u16 };

export class Definition implements Value {
  constructor(
    readonly name: Buf,
    readonly parameters: Gc<Parameter[]>,
    readonly body: Buf,
  ) {}
}

/** How what has been written depends on the place of an area. */
export const enum Depends {
  Distance32,
  Distance64,
  Page21,
  Add32,
  Add64,
  Subtract32,
  Subtract64,
}

export class Depths {
  constructor(
    public areCompared: boolean,
    /** Functions that do little but look at their frame. */
    readonly toldBy: Gc<u32[]>,
    /** A function, and one whose result it compares. */
    readonly results: Gc<[u32, u32][]>,
  ) {}
}

export class Description implements Value {
  constructor(
    /** For the result and the operands. */
    readonly letters: Buf,
    readonly flags: Buf,
    readonly text: Bytes,
  ) {}
}

export class Dest {
  constructor(
    readonly at: u32,
    readonly base: u32,
    public covered: i64,
    public end: i64,
    readonly room: i64,
    public high: i64,
    public revisits: boolean,
    public constants: u32,
    public notes: Notes,
  ) {}
}

export class Diagnostic implements Value {
  constructor(
    readonly message: string,
    /** Empty for an error that belongs to no place. */
    readonly path: Buf,
    readonly line: u32,
    readonly column: u32,
    readonly lineText: Buf,
  ) {}
}

/** What a vector consists of. */
export class Element implements Value {
  constructor(
    readonly mt: u8,
    readonly size: u32,
    readonly isUnsigned: boolean,
  ) {}

  equals(other: Element): boolean {
    return this.mt === other.mt && this.size === other.size && this.isUnsigned === other.isUnsigned;
  }
}

export class ElfHeader {
  constructor(
    readonly name: u32,
    readonly kind: u32,
    readonly flags: u64,
    readonly offset: u64,
    readonly size: u64,
    readonly link: u32,
    readonly info: u32,
    readonly align: u64,
  ) {}
}

export class Embedded {
  constructor(
    public bytes: Buf,
    public prefix: Buf,
    public suffix: Buf,
    public ifEmpty: Buf,
  ) {}
}

export class Encoded implements Value {
  constructor(
    readonly pattern: u32,
    readonly manner: Manner,
    readonly firstBound: u32,
    readonly bytes: [u32, u32],
    readonly distanceAt: u32,
  ) {}
}

export class Encoder {
  constructor(
    public assembler: Assembler | null,
    readonly filled: Buf,
    readonly encoded: Gc<Encoded[]>,
    readonly table: Gc<u32[]>,
    readonly bound: Gc<Bound[]>,
    readonly bytes: Buf,
  ) {}
}

export const enum Encoding {
  Legacy,
  Vex,
  Xop,
  Evex,
}

/** The same without a search. By the hash of the name, where a chain starts. Behind that, for each entry: where it is, and the next in the chain. */
export class Entries implements Value {
  constructor(readonly value: Gc<u32[]>) {}
}

export class Ex implements Value {
  constructor(
    readonly n: u32,
    readonly ty: u32,
    readonly aux: u32,
    /** Of what lies in memory: the members through which it has been reached. */
    readonly path: u32,
    readonly k: ExKind,
    readonly fl: u8,
    readonly bfo: u8,
    readonly bfw: u8,
  ) {}

  withN(value: u32): Ex {
    "use inline";
    return new Ex(value, this.ty, this.aux, this.path, this.k, this.fl, this.bfo, this.bfw);
  }

  withFl(value: u8): Ex {
    "use inline";
    return new Ex(this.n, this.ty, this.aux, this.path, this.k, value, this.bfo, this.bfw);
  }

  withAux(value: u32): Ex {
    "use inline";
    return new Ex(this.n, this.ty, value, this.path, this.k, this.fl, this.bfo, this.bfw);
  }

  withPath(value: u32): Ex {
    "use inline";
    return new Ex(this.n, this.ty, this.aux, value, this.k, this.fl, this.bfo, this.bfw);
  }

  withTy(value: u32): Ex {
    "use inline";
    return new Ex(this.n, value, this.aux, this.path, this.k, this.fl, this.bfo, this.bfw);
  }
}

export const enum ExKind {
  E_RV,
  E_MEM,
  E_VAR,
  E_COND,
  E_PAIR,
}

/** `mantissa * 2^exponent`. The lowest bit also stands for all that has been cut off. */
export class ExactFloat implements Value {
  constructor(
    readonly mantissa: Wide,
    readonly exponent: i32,
  ) {}
}

/** A function with external linkage that the program defines. */
export class Export implements Value {
  constructor(
    readonly name: Buf,
    readonly address: u64,
    readonly signature: Signature,
  ) {}
}

/** The error is in `Global::error`. */
export class Failed {}

export class FarInstruction implements Value {
  constructor(
    readonly len: usize,
    /** Of the byte that has the extension of the base register, and the bit. */
    readonly extension: [usize, u8] | null,
    readonly isInverted: boolean,
    /** One byte long. */
    readonly plainOpcode: u8 | null,
    readonly operandsAt: usize,
    readonly thirdRegister: u8,
  ) {}
}

export class FeaturesState {
  constructor(
    /** For what is declared from here on. */
    public now: Wide,
    readonly pushed: Gc<Wide[]>,
    public hasBecomeStrict: boolean,
    /** By symbol: zero, or one more than the number of its features among `kinds`. */
    readonly ofFunctions: Gc<u32[]>,
    readonly kinds: Gc<Wide[]>,
    /** What has been asked for, what there was, and what has come of it. */
    readonly changes: Gc<[u32, Wide, Wide][]>,
  ) {}
}

export const enum FieldKind {
  Bytes,
  /** From the end of the instruction, which has so many bytes around the start of the field. */
  Operand32,
  /** Of a `mov`, which an address turns into a `lea`. */
  NumberOrAddress,
  Branch32,
  Branch8,
  OfInstruction,
}
export type Field =
  | { readonly kind: FieldKind.Bytes; readonly value: u8 }
  | { readonly kind: FieldKind.Operand32; readonly ahead: u8; readonly behind: u8 }
  | { readonly kind: FieldKind.NumberOrAddress }
  | { readonly kind: FieldKind.Branch32 }
  | { readonly kind: FieldKind.Branch8 }
  | { readonly kind: FieldKind.OfInstruction; readonly value: RelocationKind };

export function equalsField(x: Field, y: Field): boolean {
  switch (x.kind) {
    case FieldKind.Bytes:
      return y.kind === FieldKind.Bytes && x.value === y.value;
    case FieldKind.Operand32:
      return y.kind === FieldKind.Operand32 && x.ahead === y.ahead && x.behind === y.behind;
    case FieldKind.NumberOrAddress:
      return y.kind === FieldKind.NumberOrAddress;
    case FieldKind.Branch32:
      return y.kind === FieldKind.Branch32;
    case FieldKind.Branch8:
      return y.kind === FieldKind.Branch8;
    case FieldKind.OfInstruction:
      return y.kind === FieldKind.OfInstruction && x.value === y.value;
  }
}

export class File {
  constructor(
    readonly path: Buf,
    readonly start: u32,
    readonly len: u32,
    public guard: u32,
    readonly lines: Gc<u32[]>,
  ) {}
}

export const enum FileKind {
  Object,
  Archive,
  SharedLibrary,
  Text,
}

export const enum FillingKind {
  Alignment,
  Jump,
  Repeated,
  Leb128,
}
export type Filling =
  | { readonly kind: FillingKind.Alignment; readonly to: u32; readonly most: u32; readonly with_: AsmPattern }
  | { readonly kind: FillingKind.Jump; readonly condition: u8 | null; readonly to: AsmValue }
  | { readonly kind: FillingKind.Repeated; readonly count: AsmValue; readonly with_: AsmPattern }
  | { readonly kind: FillingKind.Leb128; readonly value: AsmValue; readonly isSigned: boolean };

/** Where floating point numbers go. */
export const enum Floats {
  OwnRegisters,
  LikeIntegers,
  BothWays,
}
