// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Backend } from "./own/host.ts";
import { Arm64Form, Arm64Generator, Body } from "./records.ts";
import { Diagnostic, File } from "./records-2.ts";
import type { Filling } from "./records-2.ts";
import { Ir, Link, Node } from "./records-4.ts";
import { Options, Rules, Scope } from "./records-5.ts";
import { Template, TierState } from "./records-6.ts";
import { Tu, Tuning, Var } from "./records-7.ts";
import { X64Form, X64Generator } from "./records-8.ts";

export class FnIr implements Value {
  constructor(
    public stmt1: u32,
    public var1: u32,
    readonly scope0: u32,
    public scope1: u32,
    public label1: u32,
    public node1: u32,
    public params: u32,
    public nparams: u32,
    public flags: u32,
    public gprs: u32,
    public saveArea: u32,
    public out: u32,
    public func: u32,
  ) {}

  withFunc(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      value,
    );
  }

  withFlags(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      value,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withVar1(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      value,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withLabel1(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      value,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withParams(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      value,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withNparams(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      value,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withGprs(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      value,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withSaveArea(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      value,
      this.out,
      this.func,
    );
  }

  withStmt1(value: u32): FnIr {
    "use inline";
    return new FnIr(
      value,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withScope1(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      value,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withNode1(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      value,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }

  withOut(value: u32): FnIr {
    "use inline";
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      value,
      this.func,
    );
  }

  copy(): FnIr {
    return new FnIr(
      this.stmt1,
      this.var1,
      this.scope0,
      this.scope1,
      this.label1,
      this.node1,
      this.params,
      this.nparams,
      this.flags,
      this.gprs,
      this.saveArea,
      this.out,
      this.func,
    );
  }
}

export class FnState implements Value {
  constructor(
    public weight: u32,
    public scope: u32,
    public exprScope: u32,
    public exprMarker: u32,
    public exprCalls: boolean,
    public template: boolean,
    public isInBody: boolean,
    public atStatement: boolean,
    public hasToJump: boolean,
    public how: u8,
    public flags: u32,
    /** Of the processor. */
    public features: Wide,
    public nlabels: u32,
    /** Of labels, in static objects. */
    public pointersToTables: u32,
    public name: u32,
    public paramBase: u32,
    public labelBase: u32,
    public ret: u32,
    public retPtr: u32,
    public out: u32,
    public brk: u32,
    public cont: u32,
    public brkDepth: u32,
    public contDepth: u32,
    public unwindBase: u32,
    public default_: u32,
    public switchTy: u32,
    public switchDepth: u32,
    public isAsOnWindows: boolean,
    public gprs: u32,
    public fprs: u32,
    public stack: u32,
    public saveArea: u32,
    public bytesOfObjects: i64,
    public body: u32,
    public nextStatic: u32,
    public short: u32,
    public choice: [u32, u32, u32],
    public leave: u32,
    public leaveDepth: u32,
    /** The variables for `GetExceptionInformation`, `GetExceptionCode` and `AbnormalTermination`. */
    public ofException: [u32, u32, u32],
    public loops: u32,
    public nested: u32,
    /** How often what is no constant expression may have come to a constant, as by inlining. */
    public folds: u32,
  ) {}

  copy(): FnState {
    return new FnState(
      this.weight,
      this.scope,
      this.exprScope,
      this.exprMarker,
      this.exprCalls,
      this.template,
      this.isInBody,
      this.atStatement,
      this.hasToJump,
      this.how,
      this.flags,
      this.features,
      this.nlabels,
      this.pointersToTables,
      this.name,
      this.paramBase,
      this.labelBase,
      this.ret,
      this.retPtr,
      this.out,
      this.brk,
      this.cont,
      this.brkDepth,
      this.contDepth,
      this.unwindBase,
      this.default_,
      this.switchTy,
      this.switchDepth,
      this.isAsOnWindows,
      this.gprs,
      this.fprs,
      this.stack,
      this.saveArea,
      this.bytesOfObjects,
      this.body,
      this.nextStatic,
      this.short,
      this.choice,
      this.leave,
      this.leaveDepth,
      this.ofException,
      this.loops,
      this.nested,
      this.folds,
    );
  }
}

export class Format implements Value {
  constructor(
    /** With the leading one. */
    readonly precision: u32,
    readonly bias: i32,
  ) {}

  equals(other: Format): boolean {
    return this.precision === other.precision && this.bias === other.bias;
  }
}

/** What has been read from a table of instructions, by name. */
export class FormsArm64Form {
  constructor(
    readonly names: Buf,
    /** Where the name starts and ends, and the forms. */
    public table: Gc<[u32, u32, u32, u32][]>,
    public count: usize,
    readonly all: Gc<Arm64Form[]>,
  ) {}
}

/** What has been read from a table of instructions, by name. */
export class FormsX64Form {
  constructor(
    readonly names: Buf,
    /** Where the name starts and ends, and the forms. */
    public table: Gc<[u32, u32, u32, u32][]>,
    public count: usize,
    readonly all: Gc<X64Form[]>,
  ) {}
}

export class Found implements Value {
  constructor(
    readonly bits: u64,
    readonly end: usize,
  ) {}
}

/** What variables may get: integers, then floating point numbers. */
export class FrameRegisters implements Value {
  constructor(
    readonly betweenCalls: [u64, u64],
    readonly ofNoArgument: [u64, u64],
    readonly saved: [u64, u64],
    /** Of what is saved as a whole. */
    readonly widestSaved: u8,
    /** With an even number saved so far, and with an odd one. */
    readonly weightWorthSaving: [u32, u32],
    readonly ofArgument: (a: u32) => u8,
  ) {}
}

export class GSym implements Value {
  constructor(
    readonly name: u32,
    readonly len: u32,
    public addr: u64,
    public fl: u32,
    /** To which its address leads. */
    public hasNeighbours: boolean,
    /** In place of an address, which an object file has given it. It is treated as an import that needs no host. */
    public isNumber: boolean,
    public size: u32,
    public align: u32,
    public slot: u32,
    public stub: u32,
    public body: u32,
    public fix: u32,
    public alias: u32,
    public hash: u32,
  ) {}

  copy(): GSym {
    return new GSym(
      this.name,
      this.len,
      this.addr,
      this.fl,
      this.hasNeighbours,
      this.isNumber,
      this.size,
      this.align,
      this.slot,
      this.stub,
      this.body,
      this.fix,
      this.alias,
      this.hash,
    );
  }
}

/** Something whose size depends on where labels come to lie. */
export class Gap {
  constructor(
    readonly offset: u32,
    public size: u32,
    /** Of all up to and including this one. */
    public total: u64,
    readonly filling: Filling,
    readonly origin: u32,
  ) {}
}

export class Gen {
  constructor(
    public pc: usize,
    readonly code: Buf,
    /** Where `code` lies. */
    readonly origin: u32,
    readonly nodes: Gc<Node[]>,
    readonly vars: Gc<Var[]>,
    readonly scopes: Gc<Scope[]>,
    readonly extra: Gc<u32[]>,
    readonly alias: Gc<u32[]>,
    readonly link: Link,
    readonly tuning: Tuning,
    readonly rules: Rules,
    public free: u64,
    public pool: u64,
    public fp: u8,
    public live: boolean,
    public failed: boolean,
    readonly hasVex: boolean,
    /** The type of the widest vectors if they have upper halves, which instructions without VEX have to wait for, or else zero. */
    readonly widest: u8,
    /** Not zero if all instructions of SSE are to have VEX. */
    readonly avoidsSse: u32,
    public flagsPc: usize,
    public flagsReg: u8,
    public spill: i32,
    public spillMax: i32,
    readonly out: i32,
    public saved: u32,
    readonly pushed: Bytes,
    public savedFprs: u64,
    public hasHandler: boolean,
    readonly exit: u32,
    public counter: u32,
    readonly func: u32,
    readonly labels: Gc<u32[]>,
    public order: Gc<u64[]>,
    readonly tables: Gc<[u32, u32, u32, u32, u32][]>,
    readonly addresses: Gc<[u32, u32][]>,
    readonly cold: Gc<[u32, u32][]>,
    /** The displacements, and to where they lead. */
    readonly distances: Gc<[u32, u32][]>,
    readonly tries: Gc<[u32, u32, u32, u32][]>,
    readonly masks: u32,
  ) {}
}

export class General implements Value {
  constructor(
    readonly number: u32,
    readonly isWide: boolean,
    readonly isStackPointer: boolean,
  ) {}
}

export class Generators implements Value {
  constructor(
    readonly x64: X64Generator,
    readonly arm64: Arm64Generator,
  ) {}
}

/** What all translation units share. */
export class Global {
  constructor(
    public options: Options,
    public tuning: Tuning,
    public lazy: boolean,
    public backend: Backend | null,
    /** Keeps the tokens of a skipped body instead of pairing up braces in the text. */
    public expandsBodies: boolean,
    /** Bodies that have been skipped. */
    public toCheck: Gc<u32[]>,
    readonly text: Buf,
    public knownNames: u32,
    public prelude: u32,
    readonly files: Gc<File[]>,
    /** By the hash of the path. */
    readonly fileIndex: Gc<[u32, u32, Buf][]>,
    public includeDirs: Gc<Buf[]>,
    public firstSystemDir: i32,
    public frameworkDirs: Gc<Buf[]>,
    /** All but the one that is being read. */
    readonly tus: Gc<(Tu | null)[]>,
    public link: Link,
    readonly bodies: Gc<Body[]>,
    readonly heads: Gc<Head[]>,
    readonly templates: Gc<Template[]>,
    public templatesBeingRead: u32,
    /** Of all variables or of a set, which the linker defines. */
    public declaresBound: boolean,
    /** For exceptions of floating point arithmetic. */
    public hasTraps: boolean,
    public hasWideVectors: boolean,
    /** A packed structure may have some. */
    public misplacesVectors: boolean,
    public intrinsics: Gc<u32[]> | null,
    public generics: Gc<u32[]> | null,
    /** Zero if there is none. */
    readonly featuresOfMachine: Wide,
    public hasAlwaysInline: boolean,
    /** Some function may have to be inlined for the sake of its assembly, going by so much of the text. */
    public mayNeedConstants: boolean,
    public bytesSearched: usize,
    public mayDefineLabels: Gc<u32[]>,
    public statementsRead: u32,
    readonly spare: Gc<Ir[]>,
    readonly statics: Gc<[u32, u32, u32][]>,
    /** The symbol, the translation unit, the type. */
    readonly exported: Gc<[u32, u32, u32][]>,
    /** Where the code of the baseline starts, the symbol, the file. */
    readonly generated: Gc<[u64, u32, u32][]>,
    readonly generators: Generators,
    public tier: TierState,
    public bytesRead: u64,
    public identifiersSpared: u32,
    public error: Diagnostic,
  ) {}
}

/** The filter of `__except`, or the block of `__finally`. */
export class Handler implements Value {
  constructor(
    readonly argument: u32,
    readonly stackPointer: u32,
    /** The labels around what is guarded, unless nothing is, and that of the block of `__except`. */
    readonly labels: [u32, u32, u32],
  ) {}
}

/** What the lengths of arrays among the parameters have left for the body. */
export class Head {
  constructor(
    readonly ir: Ir,
    readonly f: FnState,
    readonly named: Gc<u32[]>,
  ) {}
}
