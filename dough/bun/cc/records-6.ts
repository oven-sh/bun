// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Assembled, Attr } from "./records.ts";
import { Depths, Ex } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Home, Ir, Job, Label, Late, Memory, Node } from "./records-4.ts";
import { Register, Scope } from "./records-5.ts";
import type { ObjectPlace } from "./records-5.ts";
import { ValueType, Var } from "./records-7.ts";
import { ThrownString } from "./records-8.ts";

/** `lsl`, `lsr`, `asr`, `ror`, `msl`, and from 8 on the extensions. */
export class Shift implements Value {
  constructor(
    readonly kind: u32,
    readonly amount: u32 | null,
  ) {}
}

export const enum Side {
  BelowFramePointer,
  AboveFramePointer,
}

export class Signature implements Value {
  constructor(
    readonly result: ValueType,
    readonly parameters: Gc<ValueType[]>,
    readonly isVariadic: boolean,
  ) {}
}

/** A translation unit. */
export class Source implements Value {
  constructor(
    readonly path: Bytes,
    /** None: the host has them. */
    readonly contents: Bytes | null,
  ) {}

  withContents(value: Bytes | null): Source {
    "use inline";
    return new Source(this.path, value);
  }
}

export class Spec implements Value {
  constructor(
    public ty: u32,
    public storage: u8,
    public at: Attr,
  ) {}

  copy(): Spec {
    return new Spec(this.ty, this.storage, this.at.copy());
  }
}

export class SroaPiece implements Value {
  constructor(
    readonly of: u32,
    readonly off: u32,
    readonly var_: u32,
  ) {}
}

export class Statement implements Value {
  constructor(
    readonly origin: u32,
    /** An error counts if the statement can be reached. */
    readonly code: Assembled | ThrownString,
    /** The unit and the text, as long as there are holes in it. */
    readonly waits: [u32, Buf] | null,
  ) {}
}

export const enum StatementFormKind {
  Undecided,
  Constant,
  Label,
  /** What is added, and to what. */
  Memory,
  Register,
  Pair,
  SameAs,
  /** The number in the pattern, and of a register whether it is a general one. */
  Late,
}
export type StatementForm =
  | { readonly kind: StatementFormKind.Undecided }
  | { readonly kind: StatementFormKind.Constant; readonly value: u8 }
  | { readonly kind: StatementFormKind.Label; readonly value: usize }
  | { readonly kind: StatementFormKind.Memory; readonly first: i64; readonly second: string }
  | { readonly kind: StatementFormKind.Register; readonly value: u8 }
  | { readonly kind: StatementFormKind.Pair; readonly first: u8; readonly second: u8 }
  | { readonly kind: StatementFormKind.SameAs; readonly value: usize }
  | { readonly kind: StatementFormKind.Late; readonly first: u8; readonly second: boolean | null };

export class StatementOperand {
  constructor(
    readonly name: u32,
    readonly constraint: Buf,
    public e: Ex,
    readonly isOutput: boolean,
    /** What an output holds at first. */
    public first: Ex | null,
  ) {}
}

/** A few lines of `typedef` make a type of any depth, or one with more parts than can be visited. */
export class Steps {
  constructor(
    public left: u32,
    readonly structuresCompared: Gc<[u32, u32][]>,
    public secondTypeIsNews: boolean,
  ) {}
}

export class Stmt implements Value {
  constructor(
    readonly op: u8,
    readonly x: u8,
    readonly pad: u16,
    readonly a: u32,
    readonly b: u32,
    readonly c: u32,
  ) {}

  withB(value: u32): Stmt {
    "use inline";
    return new Stmt(this.op, this.x, this.pad, this.a, value, this.c);
  }

  withC(value: u32): Stmt {
    "use inline";
    return new Stmt(this.op, this.x, this.pad, this.a, this.b, value);
  }

  withA(value: u32): Stmt {
    "use inline";
    return new Stmt(this.op, this.x, this.pad, value, this.b, this.c);
  }

  withX(value: u8): Stmt {
    "use inline";
    return new Stmt(this.op, value, this.pad, this.a, this.b, this.c);
  }

  withOp(value: u8): Stmt {
    "use inline";
    return new Stmt(value, this.x, this.pad, this.a, this.b, this.c);
  }
}

/** Of a statement, whose first section lies in a function. */
export class Surroundings implements Value {
  constructor(
    readonly at: u32,
    readonly given: (a: ObjectPlace) => ObjectPlace,
  ) {}
}

export class Sym implements Value {
  constructor(
    readonly ident: u32,
    readonly prev: u32,
    public ty: u32,
    public v: u32,
    public val: i64,
    public kind: u8,
    public fl: u16,
    readonly depth: u16,
    public body: u32,
  ) {}

  copy(): Sym {
    return new Sym(this.ident, this.prev, this.ty, this.v, this.val, this.kind, this.fl, this.depth, this.body);
  }
}

/** The IR of a function, kept to be copied into its callers. */
export class Template {
  constructor(
    readonly ir: Ir,
    readonly f: FnIr,
    readonly size: u32,
    readonly bytesOfVariables: u64,
    public uses: Buf,
    public places: Buf,
    readonly shape: Gc<[u8, boolean, i64][]>,
  ) {}
}

/** Code that takes the place of a function, or takes over in the middle of it. */
export class TierEntry implements Value {
  constructor(
    readonly func: u32,
    readonly place: u32,
    public code: u64,
    public labels: u32,
    /** For so long a call that has begun is left to end by itself. */
    public patience: u64,
    public isDone: boolean,
  ) {}

  copy(): TierEntry {
    return new TierEntry(this.func, this.place, this.code, this.labels, this.patience, this.isDone);
  }
}

/** The IR of a function. */
export class TierFunction {
  constructor(
    readonly nodes: Gc<Node[]>,
    readonly stmts: Gc<Stmt[]>,
    readonly vars: Gc<Var[]>,
    readonly scopes: Gc<Scope[]>,
    readonly extra: Gc<u32[]>,
    readonly alias: Gc<u32[]>,
    readonly header: FnIr,
    readonly labels: Gc<u32[]>,
    readonly frameThatIsLeft: u32,
    readonly symbolOfMemcpy: u32,
    readonly symbolOfMemset: u32,
    readonly features: Wide,
    readonly followsWindows: boolean,
  ) {}
}

export class TierState {
  constructor(
    readonly homes: Gc<Home[]>,
    readonly labels: Gc<u64[]>,
    readonly entries: Gc<TierEntry[]>,
    public taken: usize,
    /** So many of the slots lead to code. */
    public settled: u32,
    public jobs: Gc<Job[]>,
    public isOptimizing: boolean,
    /** The program runs. */
    public readsAgain: boolean,
    public depths: Depths,
  ) {}
}
