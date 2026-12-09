// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Host, Region } from "./own/host.ts";
import { Arch, AsmPlace, AsmValue } from "./records.ts";
import type { AsmArm64Operand } from "./records.ts";
import { ConstraintRegisters, Definition, Encoder, Ex, Export } from "./records-2.ts";
import { FnIr, Format, GSym } from "./records-3.ts";
import {
  ObjectSection,
  ObjectState,
  ObjectSymbol,
  Operator,
  Order,
  Patterns,
  Provisional,
  Register,
  Scope,
  Search,
  Sets,
} from "./records-5.ts";
import { Statement, Stmt } from "./records-6.ts";
import { Var, Variables } from "./records-7.ts";

/** What an object holds. */
export const enum Holds {
  Zeros,
  /** An initializer may follow. */
  ZerosSoFar,
  Variables,
  Constants,
  ConstantAddresses,
  PartOfSet,
}

/** Where the baseline keeps a variable, or a piece of one. */
export class Home implements Value {
  constructor(
    readonly named: u32,
    readonly at: i32,
    readonly off: u16,
    readonly mt: u8,
    readonly reg: u8,
    readonly addressed: boolean,
    readonly isRealigned: boolean,
  ) {}
}

/** An entry of the hash table. Its index is the number of the identifier. */
export class Ident implements Value {
  constructor(
    readonly pre: Wide,
    public mac: u32,
    public sym: u32,
    public tag: u32,
    public special: u8,
    public label: u32,
    public token: u16,
  ) {}

  copy(): Ident {
    return new Ident(this.pre, this.mac, this.sym, this.tag, this.special, this.label, this.token);
  }
}

export const enum InitializerKind {
  Absent,
  InText,
  Read,
}
export type Initializer =
  | { readonly kind: InitializerKind.Absent }
  | { readonly kind: InitializerKind.InText }
  | { readonly kind: InitializerKind.Read; readonly value: Ex };

/** What the host may call. */
export class Interface implements Value {
  constructor(
    readonly exports: Gc<Export[]>,
    /** `__attribute__((constructor))`, in the order in which they are to run. */
    readonly constructors: Gc<u64[]>,
    /** `__attribute__((destructor))`, the last to run first. */
    readonly destructors: Gc<u64[]>,
    /** Each is a `PIMAGE_TLS_CALLBACK`. */
    readonly callbacksForThreads: Gc<u64[]>,
  ) {}
}

/** What the code at `Machine::counter_ran_out` has found, and is to do. */
export class Interrupted {
  constructor(
    readonly counter: u32,
    readonly place: u32,
    /** Of a computed `goto`. */
    public target: u64,
    /** Zero for where it has been interrupted. */
    public resumeAt: u64,
    /** The answer stays the same until work is handed in. */
    public waits: boolean,
  ) {}
}

export class IntrinsicArm64Operand implements Value {
  constructor(
    /** `s`, `u`, `p`, `f` or `b`, or else `*` for a pointer and `_` for nothing. */
    readonly class_: u8,
    readonly size: u32,
    /** Zero for a scalar. */
    readonly bytes: u32,
    /** Of the vectors in a structure. */
    readonly count: u32,
  ) {}

  withBytes(value: u32): IntrinsicArm64Operand {
    "use inline";
    return new IntrinsicArm64Operand(this.class_, this.size, value, this.count);
  }
}

export const enum IntrinsicKindKind {
  /** The pattern, the parameter that becomes the first operand, and the bits. */
  Instruction,
  Function,
  List,
}
export type IntrinsicKind =
  | { readonly kind: IntrinsicKindKind.Instruction; readonly first: u32; readonly second: u32; readonly third: u8 }
  | { readonly kind: IntrinsicKindKind.Function; readonly value: u32 }
  | { readonly kind: IntrinsicKindKind.List; readonly value: Order };

export class IntrinsicState implements Value {
  constructor(
    /** By the name. */
    readonly known: Gc<[u32, Wide, u32, IntrinsicKind][]>,
    /** The hash and the place of what has been added to the text. */
    readonly texts: Gc<[u32, u32][]>,
  ) {}
}

export class Ir {
  constructor(
    readonly nodes: Gc<Node[]>,
    readonly stmts: Gc<Stmt[]>,
    readonly vars: Gc<Var[]>,
    readonly scopes: Gc<Scope[]>,
    readonly extra: Gc<u32[]>,
    readonly alias: Gc<u32[]>,
    readonly back: Buf,
  ) {}

  clone(): Ir {
    return new Ir(
      this.nodes.slice(),
      this.stmts.slice(),
      this.vars.map(x => x.copy()),
      this.scopes.map(x => x.copy()),
      this.extra.slice(),
      this.alias.slice(),
      this.back.clone(),
    );
  }
}

/** A function that has been read for the back end. */
export class Job {
  constructor(
    readonly g: u32,
    /** One more than the number of what has been asked for, or zero. */
    public entry: u32,
    readonly ir: Ir,
    readonly header: FnIr,
    readonly labels: Gc<u32[]>,
    /** What stands for their addresses. */
    readonly numbers: Gc<u64[]>,
    readonly frameThatIsLeft: u32,
    readonly memcpyAndMemset: [u32, u32],
    readonly features: Wide,
    readonly followsWindows: boolean,
  ) {}
}

/** A vector that may be read any number of times. */
export class Kept implements Value {
  constructor(
    readonly n: u32,
    readonly isAddress: boolean,
    readonly ty: u32,
  ) {}
}

export class Label implements Value {
  constructor(
    readonly ident: u32,
    readonly prev: u32,
    readonly label: u32,
    public depth: u32,
    /** The `newest_array` there. Until then, the number of variables at the first jump to it. */
    public array: u32,
  ) {}

  copy(): Label {
    return new Label(this.ident, this.prev, this.label, this.depth, this.array);
  }
}

/** What has been taken from the name to find the row. */
export const enum Last {
  AsItIs,
  Scalar,
  Lane,
}

/** An instruction with a number that is not known until all has been laid out. */
export class Late implements Value {
  constructor(
    readonly at: AsmPlace,
    readonly forms: [usize, usize],
    readonly operands: Gc<AsmArm64Operand[]>,
    readonly origin: u32,
  ) {}
}

export class Layout implements Value {
  constructor(
    readonly size: u64,
    readonly align: u64,
    readonly alignOfMembers: u64,
    readonly insistsOn: u64,
  ) {}
}

export class Level implements Value {
  constructor(
    readonly ty: u32,
    readonly off: i64,
    public i: i64,
  ) {}

  copy(): Level {
    return new Level(this.ty, this.off, this.i);
  }
}

/** 48 bytes in which tokens start, and what follows them. */
export class LexBlock implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly at: usize,
    readonly goesOn: u64,
    /** Shifted to where the flag is. */
    readonly spaced: u64,
  ) {}
}

export class Library implements Value {
  constructor(
    readonly name: Buf,
    readonly isRequired: boolean,
  ) {}
}

export class Link {
  constructor(
    readonly host: Host,
    readonly target: Arch,
    public memory: Region | null,
    readonly base: u64,
    readonly top: Gc<u32[]>,
    readonly alignments: Gc<u32[]>,
    /** By area. All that lies ahead of them may be in use. */
    readonly pieces: Gc<LinkPiece[]>,
    /** The objects in `BSS` that have an initializer, and their ends. */
    readonly large: Gc<[LinkPiece, u32][]>,
    /** The first that has happened. From then on what is linked is of no use. */
    public error: string | null,
    /** A place in the text, or zero. */
    public originOfError: u32,
    readonly names: Buf,
    readonly syms: Gc<GSym[]>,
    readonly table: Gc<u32[]>,
    readonly absolute: Gc<u32[]>,
    /** As `absolute`, with the area to which they belong, for they lie far from it. */
    readonly astray: Gc<[u32, u32][]>,
    /** How and on which area, and the place. */
    public dependent: Gc<[u32, u32][]>,
    readonly pending: Gc<[u32, u32][]>,
    readonly labels: Gc<[u32, u32, u32][]>,
    readonly wanted: Gc<u32[]>,
    /** Functions that are needed unless they are inlined. */
    public considered: Gc<u32[]>,
    readonly stubbed: Gc<u32[]>,
    /** By ascending symbol. */
    readonly threadLocals: Gc<[u32, u32][]>,
    readonly threadLocalsWithSize: usize,
    readonly paths: Gc<[u32, u32, u32, u32][]>,
    readonly tableOfPaths: Gc<u32[]>,
    public sets: Sets,
    public provisional: Gc<Provisional[]>,
    /** With the size and the alignment. */
    public common: Gc<[u32, u64, u32][]>,
    /** The hash, the place and the size. */
    readonly strings: Gc<[u32, u32, u32][]>,
    readonly tableOfStrings: Gc<u32[]>,
    /** The entry of the table that the last string has taken, if it was new. */
    public newString: u32 | null,
    /** With their priorities. */
    readonly ctors: Gc<[u16, u32][]>,
    readonly dtors: Gc<[u16, u32][]>,
    readonly callbacksForThreads: Gc<[u16, u32][]>,
    /** The words of the `RUNTIME_FUNCTION`s of which Windows has yet to be told. */
    public functions: Gc<u32[]>,
    /** To that of functions with `__try`, and to that of the entry point. */
    readonly waysToHandlers: [u32, u32],
    /** The shared ones, as the program names them. */
    readonly libraries: Gc<Buf[]>,
    public objects: ObjectState,
    public statements: Gc<Statement[]>,
    public patterns: Patterns,
    readonly encoder: Encoder,
    /** Of the function that is being generated: the node, and where its code lies. */
    public statementsPlaced: Gc<[u32, u32][]>,
    public search: Search,
    public missingLibraries: string,
    public strbuf: Buf,
    public spare: Buf,
    public indirect: boolean,
    /** There may be more code than a call reaches. */
    public callsFar: boolean,
    public sealed: boolean,
    readonly imports: Gc<[u32, u32][]>,
    public firstCall: u32,
    public counterRanOut: u32,
  ) {}
}

/** What has yet to be written to the memory of the program. Zeros at its end may be left out. */
export class LinkPiece {
  constructor(
    public at: u32,
    public bytes: Buf,
  ) {}
}

export class Literal implements Value {
  constructor(
    readonly text: Bytes,
    readonly radix: u32,
    /** With the point. */
    readonly digits: Bytes,
    readonly exponent: i32,
  ) {}
}

export class LongDouble implements Value {
  constructor(
    readonly format: Format,
    /** With the leading one. */
    readonly mantissa: Wide,
    /** With the sign. */
    readonly top: u16,
  ) {}

  equals(other: LongDouble): boolean {
    return this.format.equals(other.format) && this.mantissa.equals(other.mantissa) && this.top === other.top;
  }

  withMantissa(value: Wide): LongDouble {
    "use inline";
    return new LongDouble(this.format, value, this.top);
  }
}

/** For names that mean the same in either case. What does not fit is no such name. */
export class Lower {
  constructor(
    readonly first: Bytes,
    public second: usize,
  ) {}
}

export class Lowering {
  constructor(
    readonly registers: ConstraintRegisters,
    readonly arch: Arch,
    /** By what is read, and by what is written. */
    public taken: [Wide, Wide],
    readonly changesFramePointer: boolean,
    /** The operands of the node. */
    readonly nodes: Gc<u32[]>,
    readonly labels: Gc<u32[]>,
    /** A register and its value. */
    readonly inputs: Gc<[u8, u32][]>,
    /** A register and the variable that takes its value. */
    readonly outputs: Gc<[u8, u32][]>,
    /** Where it goes from there. */
    readonly results: Gc<[Ex, Ex][]>,
    /** The variable through which the rest is passed, and its address. */
    public stage: [u32, string] | null,
    public ahead: string,
    public behind: string,
  ) {}
}

/** What a program needs that runs where it is compiled. */
export class Machine implements Value {
  constructor(
    readonly memory: Region,
    /** The word with the address of code that leads to `Compiler::first_call`. */
    readonly firstCall: u32,
    /** The same for `Compiler::counter_ran_out`. */
    readonly counterRanOut: u32,
    /** The program does not wait for the optimizer. */
    readonly optimizesMeanwhile: boolean,
  ) {}
}

export const enum MacrosBlockKind {
  Macro,
  Repeated,
  ForEachArgument,
  ForEachCharacter,
}
export type MacrosBlock =
  | { readonly kind: MacrosBlockKind.Macro }
  | { readonly kind: MacrosBlockKind.Repeated; readonly value: u64 }
  | { readonly kind: MacrosBlockKind.ForEachArgument }
  | { readonly kind: MacrosBlockKind.ForEachCharacter };

export class MacrosMacro {
  constructor(
    readonly definition: Definition,
    public uses: u32,
  ) {}
}

/** What a row comes to for one name. */
export const enum MadeKind {
  /** The type of the function, a letter for the result and for each parameter, flags, and the text. A bit for each of them that is in a vector register, whatever its type. */
  Instruction,
  /** The type and the body. */
  Function,
  /** The type of a function from the vector of elements to the result. */
  List,
}
export type Made =
  | { readonly kind: MadeKind.Instruction; readonly first: string; readonly second: [Buf, Buf, Buf]; readonly third: u8 }
  | { readonly kind: MadeKind.Function; readonly first: string; readonly second: string }
  | { readonly kind: MadeKind.List; readonly first: string; readonly second: Order };

/** What the code generator tells about itself. */
export class Manner implements Value {
  constructor(
    readonly hasVex: boolean,
    readonly scratchVector: u8,
    readonly scratchInteger: u8,
  ) {}

  equals(other: Manner): boolean {
    return this.hasVex === other.hasVex && this.scratchVector === other.scratchVector && this.scratchInteger === other.scratchInteger;
  }
}

export class Mark implements Value {
  constructor(
    readonly stmts: u32,
    readonly scope: u32,
    readonly exprScope: u32,
    readonly exprMarker: u32,
    readonly folds: u32,
    readonly vars: u32,
    readonly bytesOfObjects: i64,
  ) {}
}

export const enum Mask {
  None,
  Merges,
  Clears,
}

export const enum MeaningKind {
  Unknown,
  Label,
  Equal,
  Computed,
  Common,
}
export type Meaning =
  | { readonly kind: MeaningKind.Unknown }
  | { readonly kind: MeaningKind.Label; readonly value: AsmPlace }
  | { readonly kind: MeaningKind.Equal; readonly value: AsmValue }
  | { readonly kind: MeaningKind.Computed; readonly first: Operator; readonly second: AsmValue; readonly third: AsmValue }
  | { readonly kind: MeaningKind.Common; readonly size: u64; readonly align: u32 };

export class Mem implements Value {
  constructor(
    readonly base: u8,
    readonly index: u8,
    /** The bits of the instruction that say what is done with the index. Without one, `THEN_ADDS` or nothing. */
    readonly how: u16,
    readonly disp: i32,
  ) {}
}

export class Memory implements Value {
  constructor(
    /** The prefix, or zero. */
    readonly segment: u8,
    readonly base: Register | null,
    readonly index: Register | null,
    readonly logOfScale: u8,
    readonly displacement: AsmValue,
    /** Zero if it has not been told. */
    readonly size: u8,
    /** To how many elements, if that has been told. */
    readonly broadcast: u8 | null,
    /** Nothing but an expression, which a jump takes for its target. */
    readonly isBare: boolean,
  ) {}

  withSize(value: u8): Memory {
    "use inline";
    return new Memory(this.segment, this.base, this.index, this.logOfScale, this.displacement, value, this.broadcast, this.isBare);
  }

  withBroadcast(value: u8 | null): Memory {
    "use inline";
    return new Memory(this.segment, this.base, this.index, this.logOfScale, this.displacement, this.size, value, this.isBare);
  }

  withIsBare(value: boolean): Memory {
    "use inline";
    return new Memory(this.segment, this.base, this.index, this.logOfScale, this.displacement, this.size, this.broadcast, value);
  }

  withSegment(value: u8): Memory {
    "use inline";
    return new Memory(value, this.base, this.index, this.logOfScale, this.displacement, this.size, this.broadcast, this.isBare);
  }

  withDisplacement(value: AsmValue): Memory {
    "use inline";
    return new Memory(this.segment, this.base, this.index, this.logOfScale, value, this.size, this.broadcast, this.isBare);
  }

  withBase(value: Register | null): Memory {
    "use inline";
    return new Memory(this.segment, value, this.index, this.logOfScale, this.displacement, this.size, this.broadcast, this.isBare);
  }

  withIndex(value: Register | null): Memory {
    "use inline";
    return new Memory(this.segment, this.base, value, this.logOfScale, this.displacement, this.size, this.broadcast, this.isBare);
  }

  withLogOfScale(value: u8): Memory {
    "use inline";
    return new Memory(this.segment, this.base, this.index, value, this.displacement, this.size, this.broadcast, this.isBare);
  }
}

export class Names implements Value {
  constructor(
    readonly shared: Buf,
    readonly archives: Gc<Buf[]>,
  ) {}
}

export class Node implements Value {
  constructor(
    readonly op: u8,
    readonly ty: u8,
    readonly fl: u8,
    readonly x: u8,
    readonly a: u32,
    readonly b: u32,
    readonly c: u32,
  ) {}

  withC(value: u32): Node {
    "use inline";
    return new Node(this.op, this.ty, this.fl, this.x, this.a, this.b, value);
  }

  withX(value: u8): Node {
    "use inline";
    return new Node(this.op, this.ty, this.fl, value, this.a, this.b, this.c);
  }

  withFl(value: u8): Node {
    "use inline";
    return new Node(this.op, this.ty, value, this.x, this.a, this.b, this.c);
  }

  withA(value: u32): Node {
    "use inline";
    return new Node(this.op, this.ty, this.fl, this.x, value, this.b, this.c);
  }

  withOp(value: u8): Node {
    "use inline";
    return new Node(value, this.ty, this.fl, this.x, this.a, this.b, this.c);
  }

  withB(value: u32): Node {
    "use inline";
    return new Node(this.op, this.ty, this.fl, this.x, this.a, value, this.c);
  }
}

/** Finds the addresses that have been noted by their places. */
export class Notes {
  constructor(
    readonly part: [u32, u32],
    public lookedAt: [u32, u32, u32],
    /** The place, the list, and the index in there, by ascending place. */
    readonly byPlace: Gc<[u32, [u8, u32]][]>,
  ) {}
}

export class ObjectFile {
  constructor(
    readonly sections: Gc<ObjectSection[]>,
    readonly symbols: Gc<ObjectSymbol[]>,
    public libraries: Gc<Buf[]>,
    /** The first name stands for the second, if nothing defines it. */
    readonly alternates: Gc<[Bytes, Bytes][]>,
    public knownAs: Gc<[usize, u32][]>,
  ) {}
}
