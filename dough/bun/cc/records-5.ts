// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Arch, Archive, AsmValue, Assembled, Binding } from "./records.ts";
import type { At } from "./records.ts";
import { Class, Contents, Convention, Ctx, Ex, Floats } from "./records-2.ts";
import { FnState, FrameRegisters, General } from "./records-3.ts";
import { Late, Library } from "./records-4.ts";
import { Shift, StatementOperand } from "./records-6.ts";

export const enum ObjectPlaceKind {
  Undefined,
  Common,
  Absolute,
  In,
  /** The symbol with this index, if nothing defines this one. */
  OrElse,
  /** The symbol with this index, which is a lower one. */
  SameAs,
  /** A symbol of the program, and what to add to its address. */
  InProgram,
  /** These two are told by the function in which assembly lies. */
  OfOperand,
  OfLabel,
}
export type ObjectPlace =
  | { readonly kind: ObjectPlaceKind.Undefined }
  | { readonly kind: ObjectPlaceKind.Common; readonly size: u64; readonly align: u32 }
  | { readonly kind: ObjectPlaceKind.Absolute; readonly value: u64 }
  | { readonly kind: ObjectPlaceKind.In; readonly section: usize; readonly offset: u64 }
  | { readonly kind: ObjectPlaceKind.OrElse; readonly value: usize }
  | { readonly kind: ObjectPlaceKind.SameAs; readonly first: usize; readonly second: i64 }
  | { readonly kind: ObjectPlaceKind.InProgram; readonly first: u32; readonly second: u32 }
  | { readonly kind: ObjectPlaceKind.OfOperand; readonly value: u32 }
  | { readonly kind: ObjectPlaceKind.OfLabel; readonly value: u32 };

export class ObjectSection {
  constructor(
    readonly name: Buf,
    readonly contents: Contents,
    /** Zeros follow. */
    readonly bytes: Bytes,
    readonly size: u64,
    readonly align: u64,
    /** Of all that have this name, only the first object's are kept. */
    public group: Bytes | null,
    readonly relocations: Gc<Pending[]>,
  ) {}
}

export class ObjectState {
  constructor(
    /** Asked ahead of the host. */
    readonly archives: Gc<Archive[]>,
    /** Asked if the host has no answer. */
    readonly lastResort: Gc<Archive[]>,
    public unopened: Gc<Buf[]>,
    public hasAny: boolean,
    public mayNeedLibraryOfCompiler: boolean,
    readonly groups: Gc<Buf[]>,
    /** Weak definitions in COFF. */
    readonly defaults: Gc<[u32, u32][]>,
    readonly alternates: Gc<[u32, u32][]>,
    readonly relocations: Gc<Relocation[]>,
    /** Where they lie, and their size. */
    public functions: Gc<[u32, u32][]>,
    readonly frames: Gc<u32[]>,
    public handlesExceptions: boolean,
    /** Places at which an instruction starts, in ascending order. */
    readonly startsOfCode: Gc<u32[]>,
    /** By symbol. */
    readonly waysToFunctions: Gc<u32[]>,
    /** That objects name, and the directories of the objects. */
    public libraries: Gc<[Buf, Buf][]>,
    /** The paths and the contents of those that wait for the end of the text, and their `units_ahead`. */
    public given: Gc<[[Buf, Buf], u32][]>,
    /** The same for what has been assembled outside of functions. */
    public assembled: Gc<[Buf, Assembled, u32][]>,
    /** The paths of files that are yet to be assembled. */
    public toAssemble: Gc<Buf[]>,
    /** That the program has named, with the hashes of their contents. */
    readonly files: Gc<[Buf, u32][]>,
    /** How many translation units have been named ahead of the object. */
    public unitsAhead: u32,
  ) {}
}

export class ObjectSymbol implements Value {
  constructor(
    readonly name: Bytes,
    readonly binding: Binding,
    readonly place: ObjectPlace,
  ) {}
}

export const enum OffsetKind {
  Fixed,
  In,
}
export type Offset =
  | { readonly kind: OffsetKind.Fixed; readonly value: AsmValue }
  | { readonly kind: OffsetKind.In; readonly first: General; readonly second: Shift | null };

export class Op implements Value {
  constructor(
    readonly k: u8,
    readonly base: u8,
    readonly index: u8,
    readonly scale: u8,
    readonly disp: i32,
  ) {}
}

export const enum Operator {
  Multiply,
  Divide,
  Remainder,
  ShiftLeft,
  ShiftRight,
  Or,
  And,
  Xor,
  OrNot,
  Add,
  Subtract,
  Equal,
  NotEqual,
  Less,
  LessOrEqual,
  Greater,
  GreaterOrEqual,
  Both,
  Either,
}

export class Ops implements Value {
  constructor(
    readonly first: Op,
    readonly second: Op,
  ) {}
}

export class Options {
  constructor(
    readonly target: Arch,
    readonly includeDirs: Gc<Buf[]>,
    readonly firstSystemIncludeDirs: Gc<Buf[]>,
    /** Searched after the compiler's own headers. */
    readonly systemIncludeDirs: Gc<Buf[]>,
    readonly lastIncludeDirs: Gc<Buf[]>,
    readonly frameworkDirs: Gc<Buf[]>,
    readonly systemFrameworkDirs: Gc<Buf[]>,
    readonly libraryDirs: Gc<Buf[]>,
    readonly systemLibraryDirs: Gc<Buf[]>,
    readonly libraries: Gc<Library[]>,
    /** Read ahead of every file: what `-D`, `-U` and `-include` stand for. */
    readonly prelude: Buf,
    public charIsUnsigned: boolean | null,
    /** Of the processor. */
    public features: Wide,
    public common: boolean,
    public gnu89Inline: boolean,
    public isC23: boolean,
    public msBitfields: boolean,
    public msExtensions: boolean,
    public noBuiltin: boolean,
    public noMathErrno: boolean,
    public reasonsToBeStrict: u8,
    public noSystemHeaders: boolean,
    public pack: u8,
    public prefersArchives: boolean,
    public shortEnums: boolean,
    public shortWchar: boolean,
    public neverOptimizes: boolean,
    /** Of functions that are not exported, in what is relocatable. */
    readonly leavesOutNames: boolean,
    /** In place of the system's root, or of the SDK of macOS. */
    public sysroot: Buf | null,
    /** For `address_of`. The caller is told of every error, so nothing is left for later. */
    readonly askedFor: Gc<Buf[]>,
    /** Where the counter of every function starts, whatever its size. */
    public optimizesAfter: u32 | null,
    readonly waitsForOptimizer: boolean,
    /** Among the `static` functions. That takes longer. */
    public leavesOutWhatIsUnused: boolean,
    /** The program has a table of symbols for others. */
    public offers: boolean,
    /** `-fvisibility=hidden` */
    public hides: boolean,
    /** For a library that is loaded late there may be no room at a fixed distance from the thread pointer. */
    public asksForThreadLocals: boolean,
    /** `-fno-strict-aliasing` */
    public anyTypeAliases: boolean,
    /** `-ffields-apart`: with `swiftcall`, up to four members have a register each. Other compilers put them together. */
    public fieldsApart: boolean,
    /** The braces in the text of a function need not pair up. */
    public expandsWhatIsSkipped: boolean,
  ) {}
}

export const enum Order {
  LowestFirst,
  HighestFirst,
}

export const enum OutcomeKind {
  Done,
  Late,
  DoesNotFit,
}
export type Outcome =
  | { readonly kind: OutcomeKind.Done; readonly first: u32; readonly second: [RelocationKind, AsmValue] | null }
  | { readonly kind: OutcomeKind.Late }
  | { readonly kind: OutcomeKind.DoesNotFit };

export class Output {
  constructor(
    public object: Assembled,
    /** By symbol, one more than its index. */
    readonly indexOf: Gc<u32[]>,
  ) {}
}

export class OwnSection {
  constructor(
    readonly name: Buf,
    readonly contents: Contents,
    readonly bytes: Buf,
    public size: u64,
    public align: u64,
    /** Empty if it is in none. */
    readonly group: Buf,
    readonly relocations: Gc<Pending[]>,
  ) {}
}

export class OwnSymbol {
  constructor(
    readonly name: Buf,
    readonly binding: Binding,
    public place: ObjectPlace,
  ) {}
}

export class Param implements Value {
  constructor(
    readonly ty: u32,
    readonly name: u32,
    readonly var_: u32,
    readonly more: u8,
  ) {}

  withTy(value: u32): Param {
    "use inline";
    return new Param(value, this.name, this.var_, this.more);
  }

  withVar(value: u32): Param {
    "use inline";
    return new Param(this.ty, this.name, value, this.more);
  }
}

export class Parameter implements Value {
  constructor(
    readonly name: Buf,
    readonly default_: Buf,
    readonly isRequired: boolean,
    readonly takesRest: boolean,
  ) {}
}

export class Parsed {
  constructor(
    readonly text: Buf,
    readonly isBasic: boolean,
    readonly isVolatile: boolean,
    readonly operands: Gc<StatementOperand[]>,
    public clobbered: Wide,
    public clobbersMemory: boolean,
    readonly labels: Gc<u32[]>,
  ) {}
}

/** What is wanted of a symbol other than its address. */
export const enum Part {
  All,
  /** A word that holds the address. */
  Word,
  Page,
  OffsetInPage,
  PageOfWord,
  OffsetOfWordInPage,
  FromStartOfProgram,
}

export class Parts implements Value {
  constructor(
    readonly real: Ex,
    /** None for a real number. */
    readonly imaginary: Ex | null,
  ) {}
}

export const enum PassedKind {
  NotAtAll,
  /** Each of the `parts` like a scalar. */
  InRegisters,
  InParts,
  OnStack,
  /** The address of a copy, like a scalar. */
  ByReference,
}
export type Passed =
  | { readonly kind: PassedKind.NotAtAll }
  | { readonly kind: PassedKind.InRegisters; readonly value: u8 }
  | { readonly kind: PassedKind.InParts; readonly value: Gc<[u32, u8][]> }
  | { readonly kind: PassedKind.OnStack; readonly value: u32 }
  | { readonly kind: PassedKind.ByReference };

export class PatternPattern implements Value {
  constructor(
    readonly effects: u32,
    readonly results: u32,
    readonly operands: u32,
    readonly at: u32,
  ) {}
}

export class Patterns {
  constructor(
    readonly words: Gc<u32[]>,
    readonly texts: Buf,
    /** The hash of what has been asked for, where that lies in `texts`, and the pattern. */
    readonly known: Gc<[u32, u32, u32, u32][]>,
  ) {}
}

export class Pending implements Value {
  constructor(
    readonly offset: u64,
    readonly kind: RelocationKind,
    /** To a word that holds the address of the symbol. */
    readonly isIndirect: boolean,
    readonly symbol: usize,
    readonly addend: i64,
  ) {}
}

/** What the arguments have taken up so far. */
export class Places implements Value {
  constructor(
    public gpr: u32,
    public fpr: u32,
    public stack: u32,
    /** The most that anything on the stack asks for. */
    public align: u32,
    public gprs: u32,
    public fprs: u32,
    /** One if an argument takes up its position in both kinds of registers. */
    readonly ofOtherKind: u32,
    /** A bit for each type. */
    public inFpr: u16,
    public floats: Floats,
    /** What lies on the stack takes no more than its size. */
    public packs: boolean,
    readonly convention: Convention,
    /** By position. */
    readonly numbersOfGprs: Bytes,
    public how: u8,
  ) {}
}

export class PpFrame implements Value {
  constructor(
    readonly p: usize,
    readonly file: u32,
    readonly dir: i32,
    readonly guard: u32,
    readonly guardDepth: u32,
    readonly conds: u32,
    readonly presumed: Presumed,
  ) {}
}

export class PpMacro implements Value {
  constructor(
    readonly prev: u32,
    /** An earlier one of that name, so chosen that any is found in few steps, and how many there are before this one. */
    readonly leap: u32,
    readonly depth: u32,
    readonly src: u32,
    public body: u32,
    public nbody: u32,
    public nparams: u16,
    readonly kind: u8,
    public ready: boolean,
    public busy: boolean,
    public variadic: boolean,
    public usesArgs: boolean,
    public pastes: boolean,
  ) {}

  copy(): PpMacro {
    return new PpMacro(
      this.prev,
      this.leap,
      this.depth,
      this.src,
      this.body,
      this.nbody,
      this.nparams,
      this.kind,
      this.ready,
      this.busy,
      this.variadic,
      this.usesArgs,
      this.pastes,
    );
  }
}

export class PpVal implements Value {
  constructor(
    readonly v: i64,
    readonly u: boolean,
  ) {}
}

/** What `#line` has said. */
export class Presumed implements Value {
  constructor(
    readonly linesMore: i32,
    /** The place of a string literal, or zero. */
    readonly name: u32,
  ) {}

  withName(value: u32): Presumed {
    "use inline";
    return new Presumed(this.linesMore, value);
  }

  withLinesMore(value: i32): Presumed {
    "use inline";
    return new Presumed(value, this.name);
  }
}

/** A weak definition, which counts if there is no other. */
export class Provisional implements Value {
  constructor(
    readonly of: u32,
    readonly standIn: u32,
    readonly tu: u32,
    readonly sym: u32,
  ) {}
}

/** How far the branches of a function have to get. */
export const enum Reach {
  Within32Kb,
  Within1Mb,
  Anywhere,
}

/** What has been interrupted in order to read a body. */
export class Reading {
  constructor(
    readonly places: [usize, usize, usize],
    readonly tokens: [u32, u32, u32, u32, u32, u64],
    readonly limits: [u32, u32, u32, [u32, u32]],
    readonly file: [u32, i32, u32, Presumed],
    readonly levelsLeft: u32,
    readonly pragmas: [u32, Gc<[u32, u32][]>],
    readonly counts: [u32, u32, u32, u32, u32, u32, u16],
    readonly bytes: [u8, u8, u8],
    public f: FnState,
    readonly stacks: [Gc<Ctx[]>, Buf, Gc<PpFrame[]>] | null,
  ) {}
}

export class Register implements Value {
  constructor(
    readonly class_: Class,
    readonly number: u8,
    readonly size: u8,
  ) {}

  withNumber(value: u8): Register {
    "use inline";
    return new Register(this.class_, value, this.size);
  }
}

export class Relocation implements Value {
  constructor(
    public at: u32,
    readonly kind: RelocationKind,
    readonly symbol: u32,
    readonly addend: i64,
  ) {}

  copy(): Relocation {
    return new Relocation(this.at, this.kind, this.symbol, this.addend);
  }
}

export const enum RelocationKind {
  Address64,
  Address32,
  /** From the start of the program. */
  Offset32,
  Distance64,
  /** In data it is `Near32`, in code `Operand32`. */
  Distance32,
  Near32,
  Operand32,
  Branch32,
  /** These four change what is there, and come in pairs. */
  Add32,
  Add64,
  Subtract32,
  Subtract64,
  Branch26,
  Branch19,
  Branch14,
  Near21,
  Page21,
  OffsetInPage,
  OffsetInTable,
}

/** What a symbol of an object has become. */
export const enum ResolvedKind {
  /** A symbol of the program, and what to add to its address. */
  At,
  Number,
  Dropped,
  ForEachThread,
}
export type Resolved =
  | { readonly kind: ResolvedKind.At; readonly first: u32; readonly second: i64 }
  | { readonly kind: ResolvedKind.Number; readonly value: u64 }
  | { readonly kind: ResolvedKind.Dropped }
  | { readonly kind: ResolvedKind.ForEachThread };

/** In a bundle. */
export const enum Role {
  Library,
  EntryPoint,
  /** There is nothing else to run. */
  WholeBundle,
}

export class Row implements Value {
  constructor(
    readonly signature: Bytes,
    readonly body: Bytes,
    readonly word: Bytes | null,
    readonly size: u32 | null,
  ) {}
}

/** What the calling convention makes of the registers and the stack. */
export class Rules {
  constructor(
    readonly arguments_: Bytes,
    readonly temps: u64,
    /** From one instruction to the next. */
    readonly scratch: u8,
    readonly variables: FrameRegisters,
    readonly bytesBelowStackPointer: i32,
    /** What a call takes on the stack at the least. */
    readonly bytesOfHome: u32,
    /** The stack only grows by a page at a time, frames are described, and 16 bytes come back in a vector. */
    readonly isWindows: boolean,
  ) {}
}

export class Scope implements Value {
  constructor(
    public parent: u32,
    public calls: u32,
    public own: u64,
    public down: u64,
    public bytes: [u32, u32],
  ) {}

  copy(): Scope {
    return new Scope(this.parent, this.calls, this.own, this.down, this.bytes);
  }
}

export class Search {
  constructor(
    public first: Gc<Buf[]>,
    public ofFrameworks: Gc<Buf[]>,
    public ofSystem: Gc<Buf[]>,
    public prefersArchives: boolean,
    readonly known: Gc<[Buf, boolean][]>,
  ) {}
}

export class Sets {
  constructor(
    public names: Gc<Buf[]>,
    /** By ascending place. */
    public members: Gc<SetsMember[]>,
    /** With the symbol. */
    public leftOut: Gc<[u16, u32][]>,
    public areGathered: boolean,
  ) {}
}

/** It waits in `ASIDE` until all are known. */
export class SetsMember implements Value {
  constructor(
    readonly set: u16,
    readonly at: u32,
    readonly size: u32,
    readonly align: u32,
  ) {}
}
