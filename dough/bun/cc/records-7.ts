// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { F32, F64, I16, I32, I64, I8 } from "./constants-2.ts";
import { U16, U8 } from "./constants-4.ts";
import { Arg, AsmShared, Assembler } from "./records.ts";
import { Case, Convention, Ctx, Cut, FeaturesState } from "./records-2.ts";
import type { DeclOp, DeclSection } from "./records-2.ts";
import { FnIr, FnState, Global } from "./records-3.ts";
import { Ident, IntrinsicState, Ir, Label, Level } from "./records-4.ts";
import { Param, PpFrame, PpMacro, Presumed, Scope } from "./records-5.ts";
import { SroaPiece, Stmt, Sym } from "./records-6.ts";

/** A translation unit. */
export class Tu {
  constructor(
    /** Only the one that is being read has it, as `ir`. */
    public g: Global,
    public p: usize,
    /** The tokens that are next lie from here to `ce` in `toks`, where one is that is not `DONE`. */
    public cp: u32,
    public ce: u32,
    public tok: u64,
    /** A stack: the tokens from the text at `batch`, and from `sbase` on what macros are replaced by. */
    public toks: Gc<u64[]>,
    public batch: u32,
    public block: usize,
    public blockSolid: u64,
    public blockGoesOn: u64,
    public idBrace: u32,
    public macroAt: usize,
    /** Of the body that is read late, behind which nothing is wanted. */
    public endOfBody: usize,
    public sp: u8,
    public inDirective: boolean,
    public pack: u8,
    public isTypeOfMember: boolean,
    public memberFound: u32,
    /** Of `#pragma data_seg`. */
    public section: DeclSection,
    /** By symbol, for the definition that follows. */
    public sectionsDeclared: Gc<[u32, DeclSection][]>,
    public tableMask: u32,
    public macLimit: u32,
    public hide0: u32,
    public hideN: u32,
    public lastTable: u32,
    public room: u32,
    public idents: Gc<Ident[]>,
    public longNames: Buf,
    public macros: Gc<PpMacro[]>,
    public macroToks: Gc<u64[]>,
    public macroArgs: Gc<Arg[]>,
    public macroParams: Gc<u32[]>,
    public ctxs: Gc<Ctx[]>,
    public endsSeen: u32,
    public expansions: u32,
    public sbase: u32,
    public collecting: u32,
    public xout: Gc<u64[]>,
    public ptok: u64,
    public frames: Gc<PpFrame[]>,
    /** Those that had been there for the body that is read late. */
    public levelsLeft: u32,
    public conds: Buf,
    /** Around the part of an `#if` that is being read, so that its value does not count. */
    public conditionsDecided: u32,
    public builtinsBeingRead: u32,
    /** The names of functions that are not static. */
    public declaredInline: Gc<u32[]>,
    /** All that have ever been pushed, each with the number of the one below it. */
    public packs: Gc<[u8, u32][]>,
    public packPushed: u32,
    public once: Gc<u32[]>,
    public onceHidden: [u32, u32],
    public unbalanced: Gc<u32[]>,
    public pushed: Gc<[u32, u32][]>,
    public main: u32,
    public file: u32,
    public dir: i32,
    public guard: u32,
    public guardDepth: u32,
    public atFileStart: usize,
    public presumed: Presumed,
    public counter: u32,
    public includes: u32,
    public idVaArgs: u32,
    public index: u32,
    public types: Gc<Type[]>,
    public members: Gc<TypesMember[]>,
    public memberNames: Gc<u32[]>,
    /** The members of large records, by the first and the name. */
    public memberTable: Gc<u32[]>,
    public membersInTable: Gc<u32[]>,
    public memberStack: Gc<TypesMember[]>,
    public params: Gc<Param[]>,
    public paramStack: Gc<Param[]>,
    public ops: Gc<DeclOp[]>,
    public syms: Gc<Sym[]>,
    public tVoidp: u32,
    public tNullptr: u32,
    public tValist: u32,
    public tWchar: u32,
    public tSize: u32,
    public tPtrdiff: u32,
    /** By the type of the parts. */
    public complexTypes: Gc<u32[]>,
    /** The unsigned kind with values that the signed one of the next rank does not have. */
    public asLargeAsNext: u8,
    public convention: Convention,
    public depth: u16,
    public tentative: Gc<u32[]>,
    /** That declarations ask for, behind the symbol and the first body that knows. */
    public alignments: Gc<[u32, u32, u32][]>,
    public ir: Ir,
    public f: FnState,
    public held: Gc<Stmt[]>,
    public cases: Gc<Case[]>,
    public args: Gc<u32[]>,
    public initDepth: u32,
    /** Outside of code, and what had been noted ahead of it. */
    public lastLiteral: [u32, [u32, u32, u32]],
    public inStatic: u32,
    public wantsConstant: u32,
    public levels: Gc<Level[]>,
    public labels: Gc<Label[]>,
    public localLabels: Gc<u32[]>,
    public unwind: Gc<Unwind[]>,
    public gotos: Gc<[u32, u32, u32][]>,
    public captured: Gc<u64[]>,
    /** Those of the body that has been skipped last follow if it is read again from the text. */
    public tokensOfBodies: u32,
    public subst: Gc<u32[]>,
    public assigned: Gc<u32[]>,
    public cuts: Gc<Cut[]>,
    public pieces: Gc<SroaPiece[]>,
    /** Two of `cuts` with offsets, and a size. */
    public copiesBetweenCuts: Gc<[u32, u32, u32, u32, u32][]>,
    public named: Gc<u32[]>,
    public namedBase: u32,
    public userLabels: Gc<u32[]>,
    public asm: UnitState,
    public vectors: VectorState,
    public intrinsics: IntrinsicState,
    /** What `#pragma weak` and `#pragma redefine_extname` have said. */
    public weakNames: Gc<u32[]>,
    public weakAliases: Gc<[u32, u32][]>,
    public externalNames: Gc<[u32, u32][]>,
    public atomicButIncomplete: Gc<u32[]>,
    public features: FeaturesState,
    /** The variables that lie somewhat behind their place in the frame. */
    public realigned: Gc<u32[]>,
  ) {}

  moved(): Tu {
    return new Tu(
      this.g,
      this.p,
      this.cp,
      this.ce,
      this.tok,
      this.toks,
      this.batch,
      this.block,
      this.blockSolid,
      this.blockGoesOn,
      this.idBrace,
      this.macroAt,
      this.endOfBody,
      this.sp,
      this.inDirective,
      this.pack,
      this.isTypeOfMember,
      this.memberFound,
      this.section,
      this.sectionsDeclared,
      this.tableMask,
      this.macLimit,
      this.hide0,
      this.hideN,
      this.lastTable,
      this.room,
      this.idents,
      this.longNames,
      this.macros,
      this.macroToks,
      this.macroArgs,
      this.macroParams,
      this.ctxs,
      this.endsSeen,
      this.expansions,
      this.sbase,
      this.collecting,
      this.xout,
      this.ptok,
      this.frames,
      this.levelsLeft,
      this.conds,
      this.conditionsDecided,
      this.builtinsBeingRead,
      this.declaredInline,
      this.packs,
      this.packPushed,
      this.once,
      this.onceHidden,
      this.unbalanced,
      this.pushed,
      this.main,
      this.file,
      this.dir,
      this.guard,
      this.guardDepth,
      this.atFileStart,
      this.presumed,
      this.counter,
      this.includes,
      this.idVaArgs,
      this.index,
      this.types,
      this.members,
      this.memberNames,
      this.memberTable,
      this.membersInTable,
      this.memberStack,
      this.params,
      this.paramStack,
      this.ops,
      this.syms,
      this.tVoidp,
      this.tNullptr,
      this.tValist,
      this.tWchar,
      this.tSize,
      this.tPtrdiff,
      this.complexTypes.slice(),
      this.asLargeAsNext,
      this.convention,
      this.depth,
      this.tentative,
      this.alignments,
      this.ir,
      this.f.copy(),
      this.held,
      this.cases,
      this.args,
      this.initDepth,
      this.lastLiteral,
      this.inStatic,
      this.wantsConstant,
      this.levels,
      this.labels,
      this.localLabels,
      this.unwind,
      this.gotos,
      this.captured,
      this.tokensOfBodies,
      this.subst,
      this.assigned,
      this.cuts,
      this.pieces,
      this.copiesBetweenCuts,
      this.named,
      this.namedBase,
      this.userLabels,
      this.asm,
      this.vectors,
      this.intrinsics,
      this.weakNames,
      this.weakAliases,
      this.externalNames,
      this.atomicButIncomplete,
      this.features,
      this.realigned,
    );
  }

  become(other: Tu): void {
    this.g = other.g;
    this.p = other.p;
    this.cp = other.cp;
    this.ce = other.ce;
    this.tok = other.tok;
    this.toks = other.toks;
    this.batch = other.batch;
    this.block = other.block;
    this.blockSolid = other.blockSolid;
    this.blockGoesOn = other.blockGoesOn;
    this.idBrace = other.idBrace;
    this.macroAt = other.macroAt;
    this.endOfBody = other.endOfBody;
    this.sp = other.sp;
    this.inDirective = other.inDirective;
    this.pack = other.pack;
    this.isTypeOfMember = other.isTypeOfMember;
    this.memberFound = other.memberFound;
    this.section = other.section;
    this.sectionsDeclared = other.sectionsDeclared;
    this.tableMask = other.tableMask;
    this.macLimit = other.macLimit;
    this.hide0 = other.hide0;
    this.hideN = other.hideN;
    this.lastTable = other.lastTable;
    this.room = other.room;
    this.idents = other.idents;
    this.longNames = other.longNames;
    this.macros = other.macros;
    this.macroToks = other.macroToks;
    this.macroArgs = other.macroArgs;
    this.macroParams = other.macroParams;
    this.ctxs = other.ctxs;
    this.endsSeen = other.endsSeen;
    this.expansions = other.expansions;
    this.sbase = other.sbase;
    this.collecting = other.collecting;
    this.xout = other.xout;
    this.ptok = other.ptok;
    this.frames = other.frames;
    this.levelsLeft = other.levelsLeft;
    this.conds = other.conds;
    this.conditionsDecided = other.conditionsDecided;
    this.builtinsBeingRead = other.builtinsBeingRead;
    this.declaredInline = other.declaredInline;
    this.packs = other.packs;
    this.packPushed = other.packPushed;
    this.once = other.once;
    this.onceHidden = other.onceHidden;
    this.unbalanced = other.unbalanced;
    this.pushed = other.pushed;
    this.main = other.main;
    this.file = other.file;
    this.dir = other.dir;
    this.guard = other.guard;
    this.guardDepth = other.guardDepth;
    this.atFileStart = other.atFileStart;
    this.presumed = other.presumed;
    this.counter = other.counter;
    this.includes = other.includes;
    this.idVaArgs = other.idVaArgs;
    this.index = other.index;
    this.types = other.types;
    this.members = other.members;
    this.memberNames = other.memberNames;
    this.memberTable = other.memberTable;
    this.membersInTable = other.membersInTable;
    this.memberStack = other.memberStack;
    this.params = other.params;
    this.paramStack = other.paramStack;
    this.ops = other.ops;
    this.syms = other.syms;
    this.tVoidp = other.tVoidp;
    this.tNullptr = other.tNullptr;
    this.tValist = other.tValist;
    this.tWchar = other.tWchar;
    this.tSize = other.tSize;
    this.tPtrdiff = other.tPtrdiff;
    this.complexTypes = other.complexTypes.slice();
    this.asLargeAsNext = other.asLargeAsNext;
    this.convention = other.convention;
    this.depth = other.depth;
    this.tentative = other.tentative;
    this.alignments = other.alignments;
    this.ir = other.ir;
    this.f = other.f.copy();
    this.held = other.held;
    this.cases = other.cases;
    this.args = other.args;
    this.initDepth = other.initDepth;
    this.lastLiteral = other.lastLiteral;
    this.inStatic = other.inStatic;
    this.wantsConstant = other.wantsConstant;
    this.levels = other.levels;
    this.labels = other.labels;
    this.localLabels = other.localLabels;
    this.unwind = other.unwind;
    this.gotos = other.gotos;
    this.captured = other.captured;
    this.tokensOfBodies = other.tokensOfBodies;
    this.subst = other.subst;
    this.assigned = other.assigned;
    this.cuts = other.cuts;
    this.pieces = other.pieces;
    this.copiesBetweenCuts = other.copiesBetweenCuts;
    this.named = other.named;
    this.namedBase = other.namedBase;
    this.userLabels = other.userLabels;
    this.asm = other.asm;
    this.vectors = other.vectors;
    this.intrinsics = other.intrinsics;
    this.weakNames = other.weakNames;
    this.weakAliases = other.weakAliases;
    this.externalNames = other.externalNames;
    this.atomicButIncomplete = other.atomicButIncomplete;
    this.features = other.features;
    this.realigned = other.realigned;
  }

  swapWith(other: Tu): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

export class Tuning implements Value {
  constructor(
    /** The largest function that is inlined, in nodes and statements. */
    readonly inline: u32,
    /** The same for `__attribute__((always_inline))`. */
    readonly inlineAlways: u32,
    readonly counts: boolean,
    readonly optimizesAfter: u32 | null,
    readonly turnsPerNode: u32,
  ) {}

  withCounts(value: boolean): Tuning {
    "use inline";
    return new Tuning(this.inline, this.inlineAlways, value, this.optimizesAfter, this.turnsPerNode);
  }

  withOptimizesAfter(value: u32 | null): Tuning {
    "use inline";
    return new Tuning(this.inline, this.inlineAlways, this.counts, value, this.turnsPerNode);
  }

  withTurnsPerNode(value: u32): Tuning {
    "use inline";
    return new Tuning(this.inline, this.inlineAlways, this.counts, this.optimizesAfter, value);
  }

  withInline(value: u32): Tuning {
    "use inline";
    return new Tuning(value, this.inlineAlways, this.counts, this.optimizesAfter, this.turnsPerNode);
  }
}

export class Type implements Value {
  constructor(
    public kind: u8,
    public fl: u8,
    public mt: u8,
    public abi: u8,
    public align: u32,
    public size: i64,
    public base: u32,
    public first: u32,
    public n: u32,
    public nall: u32,
    readonly origin: u32,
    /** Whatever the type itself asks for. No more than 16. */
    public alignOfMembers: u8,
    /** The logarithm of the alignment that an attribute asks for, which Microsoft's packing does not take away. */
    public insistsOn: u8,
    public len: i64,
    public ptr: [u32, u32, u32, u32],
    public shape: u32,
    public numbers: u32,
  ) {}

  copy(): Type {
    return new Type(
      this.kind,
      this.fl,
      this.mt,
      this.abi,
      this.align,
      this.size,
      this.base,
      this.first,
      this.n,
      this.nall,
      this.origin,
      this.alignOfMembers,
      this.insistsOn,
      this.len,
      this.ptr,
      this.shape,
      this.numbers,
    );
  }
}

export class TypesMember implements Value {
  constructor(
    readonly name: u32,
    readonly ty: u32,
    readonly off: u32,
    readonly bfo: u8,
    readonly bfw: u8,
    readonly isBf: boolean,
    readonly unit: u8,
  ) {}

  withOff(value: u32): TypesMember {
    "use inline";
    return new TypesMember(this.name, this.ty, value, this.bfo, this.bfw, this.isBf, this.unit);
  }

  withBfo(value: u8): TypesMember {
    "use inline";
    return new TypesMember(this.name, this.ty, this.off, value, this.bfw, this.isBf, this.unit);
  }

  withUnit(value: u8): TypesMember {
    "use inline";
    return new TypesMember(this.name, this.ty, this.off, this.bfo, this.bfw, this.isBf, value);
  }
}

export class UnitState {
  constructor(
    public shared: AsmShared,
    /** Reads every `asm` at file scope. */
    public outside: Assembler | null,
    /** For global register variables. */
    public reserved: Wide,
    public isFileOfAssembly: boolean,
    readonly declaredNaked: Gc<u32[]>,
    /** Names that may yet be declared `static`, and their symbols. */
    public undeclared: Gc<[Buf, u32][]>,
  ) {}
}

export const enum UnreadableKind {
  Damaged,
  ForAnotherPlatform,
  Unsupported,
}
export type Unreadable =
  | { readonly kind: UnreadableKind.Damaged }
  | { readonly kind: UnreadableKind.ForAnotherPlatform }
  | { readonly kind: UnreadableKind.Unsupported; readonly value: string };

/** What leaving a block has to do: restore the stack pointer or call a function. */
export class Unwind implements Value {
  constructor(
    readonly func: u32,
    public what: u32,
  ) {}

  copy(): Unwind {
    return new Unwind(this.func, this.what);
  }
}

export const enum Use {
  Read,
  Written,
  Both,
}

export const enum ValueType {
  Void,
  Bool,
  I8,
  U8,
  I16,
  U16,
  I32,
  U32,
  I64,
  U64,
  F32,
  F64,
  Pointer,
  /** `const char *` */
  String,
  NapiEnv,
  NapiValue,
  NapiCallbackInfo,
  /** A structure, a union, `long double` or `__int128`. */
  Other,
}

export class Var implements Value {
  constructor(
    public mt: u8,
    public fl: u8,
    public reg: u8,
    public hint: u8,
    public size: u32,
    public align: u32,
    public scope: u32,
    public weight: u32,
    public off: i32,
    public same: u32,
    public addrs: u32,
    public numbers: u32,
  ) {}

  copy(): Var {
    return new Var(
      this.mt,
      this.fl,
      this.reg,
      this.hint,
      this.size,
      this.align,
      this.scope,
      this.weight,
      this.off,
      this.same,
      this.addrs,
      this.numbers,
    );
  }
}

export class Variables implements Value {
  constructor(
    readonly f: FnIr,
    readonly vars: Gc<Var[]>,
    readonly scopes: Gc<Scope[]>,
    readonly extra: Gc<u32[]>,
  ) {}
}

export class VectorState implements Value {
  constructor(readonly types: Gc<u32[]>) {}
}
