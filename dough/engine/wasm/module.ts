"use dough";
import { atomicAdd, atomicExchange, compareExchange, fixed, int, u64 } from "dough";
import { DefType } from "./front.ts";
import type { ValType } from "./front.ts";

export const enum Kind {
  Func,
  Table,
  Memory,
  Global,
  Tag,
}

export class Limits {
  constructor(
    readonly least: number,
    /** -1 if there is none. */
    readonly most: number,
    readonly isShared: boolean,
    readonly is64: boolean,
  ) {}
}

export class TableType {
  init: Expr | null = null;
  constructor(
    readonly elem: ValType,
    readonly limits: Limits,
  ) {}
}

export class GlobalType {
  init: Expr | null = null;
  /** Among the words of the instance, or -1 if it has an object of its own. */
  place: i32 = -1;
  /** What it holds is among the `structs` of the instance as well. */
  isAtHand = false;
  constructor(
    readonly type: ValType,
    readonly isMutable: boolean,
  ) {}
}

export class Import {
  constructor(
    readonly module: string,
    readonly name: string,
    readonly kind: Kind,
    /** Among those of its kind. */
    readonly index: u32,
  ) {}
}

export class Export {
  constructor(
    readonly name: string,
    readonly kind: Kind,
    readonly index: u32,
  ) {}
}

export const enum Form {
  Bits,
  Null,
  Func,
  Global,
  Code,
}

/** A constant expression. */
export class Expr {
  low: u64 = 0n;
  high: u64 = 0n;
  index: u32 = 0;
  body: Body | null = null;
  constructor(readonly form: Form) {}
}

export const enum Mode {
  Active,
  Passive,
  Declared,
}

export class Elements {
  table: u32 = 0;
  offset: Expr | null = null;
  /** One of the two is empty. */
  readonly funcs: u32[] = [];
  readonly exprs: Expr[] = [];
  constructor(
    readonly mode: Mode,
    public type: ValType,
  ) {}
}

export class Data {
  constructor(
    readonly memory: u32,
    /** Null if it is passive. */
    readonly offset: Expr | null,
    readonly start: u32,
    readonly length: u32,
  ) {}
}

export class Custom {
  constructor(
    readonly name: string,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

/** The code of a function. */
export class Body {
  /** Where its head is, or 0. */
  entry: u32 = 0;
  /** Where its translation begins, or 0, where the instructions end, and where it ends. */
  plain: u32 = 0;
  last: u32 = 0;
  after: u32 = 0;
  /** The first register that is no local, and whether the one below is always 0. */
  temporaries: u32 = 0;
  hasZero = false;
  hasRefs = false;
  isBraided = false;
  /** That has not worked. */
  isPlainForGood = false;
  /** A head whose gates lead to its braid while it has a copy, or 0 */
  aside: u32 = 0;
  /** Of the order for that, or 0 */
  ticket: u32 = 0;
  /** How often that has been put off */
  putOff = 0;
  /** Of that copy, or 0, and of what gives it its arguments. */
  number: u32 = 0;
  /** Where the heads of its loops are in the translation and in the module, if they are counted. */
  rounds: u32[] = [];
  /** What it calls by number or has been seen to call, and whether that may not be all. Known if it is translated and watched. */
  callees: u32[] = [];
  callsBlindly = false;
  constructor(
    readonly index: u32,
    readonly type: DefType,
    readonly start: u32,
    readonly end: u32,
    readonly isConstant: boolean,
  ) {}
}

/** Translations that other threads make in case they are needed. It begins with how much is taken, and with the place of each. */
export class Shelf {
  usedAt: number = performance.now();
  asked = 0;
  private readonly first: int;
  private readonly room: int;

  constructor(
    readonly bytes: Uint8Array,
    m: Module,
  ) {
    this.first = m.funcs.length - m.bodies.length;
    this.room = 4 + 4 * m.bodies.length;
  }

  /** 0 if it is not there. Nobody is going to begin it. */
  placeOf(body: Body): int {
    this.usedAt = performance.now();
    this.asked++;
    return int(atomicExchange(this.bytes, 4 + 4 * (body.index - this.first), 2, 1n)) & -2;
  }

  put(body: Body, make: () => Uint8Array): void {
    const slot = 4 + 4 * (body.index - this.first);
    const made = compareExchange(this.bytes, slot, 2, 0n, 1n) === 0n ? make() : null;
    if (made === null) return;
    const at = this.room + int(atomicAdd(this.bytes, 0, 2, u64((made.length + 3) & -4)));
    if (at + made.length > this.bytes.length) return;
    this.bytes.set(made, at);
    atomicExchange(this.bytes, slot, 2, u64(at));
  }
}

export const AT_HAND = 8192;

/** There is always room for so many, so compiled code need not look at the length. */
export class TypesAtHand {
  readonly all: Tail<Fixed<DefType>>;

  constructor(count: Int<8192, 8192>, none: DefType) {
    this.all = fixed<DefType>(count, none);
  }
}

export class Module implements Alone {
  readonly types: DefType[] = [];
  hasStructs = false;
  typesAtHand: TypesAtHand | null = null;
  readonly imports: Import[] = [];
  readonly exports: Export[] = [];
  /** The imported ones come first. */
  readonly funcs: DefType[] = [];
  readonly tables: TableType[] = [];
  readonly memories: Limits[] = [];
  readonly globals: GlobalType[] = [];
  readonly tags: DefType[] = [];
  /** How many of each kind are imported. */
  readonly imported: u32[] = [0, 0, 0, 0, 0];
  readonly elements: Elements[] = [];
  readonly data: Data[] = [];
  readonly customs: Custom[] = [];
  /** Of the functions that are not imported. */
  readonly bodies: Body[] = [];
  /** Those that `ref.func` may name. */
  readonly declared = new Set<u32>();
  start: int = -1;
  dataCount: int = -1;
  globalWords: u32 = 0;
  hasStringBuiltins = false;
  /** What is imported from there is its own name. */
  constantsFrom: string | null = null;
  /** The start and the length of each of its translations. */
  readonly code: u32[] = [];
  /** One more than its place among those of the machine, or 0. */
  /** Not all its instances have a memory that is far. */
  needsTests = false;
  holdings: u32 = 0;
  /** Of the bytes, if there is a use for it. */
  digest = "";
  /** By function: how often it has been called and its loops have gone round. Empty if nobody asks. */
  work = new Float64Array(0);
  shelf: Shelf | null = null;
  /** The functions that have a head */
  readonly headed: u32[] = [];
  /** What the thread that braids knows: which one it is, the number of the module there, how many of `headed` */
  toldTo: int = 0;
  toldAs: int = 0;
  /** Since this has last been looked at, if it is watched */
  readonly braided: u32[] = [];
  told: int = 0;
  /** In that thread: its types, by the numbers that they have in the code */
  readonly typesInCode = new Map<i32, DefType>();
  /** Of what engine/wasm/native.ts knows of it, or -1. */
  known: int = -1;

  constructor(readonly bytes: Lasting<Uint8Array>) {}
}

export const RANKS = 1 << 20;

/** The functions that can be referred to, numbered by type. */
export class Ranks {
  /** By function: `RANKS` times the number of its type, and its place among those of that type. Or 0. */
  readonly of: Uint32Array;
  readonly numbers = new Map<DefType, u32>();

  constructor(m: Module) {
    const counts: u32[] = [0];
    this.of = new Uint32Array(m.funcs.length);
    for (const body of m.bodies) {
      if (!m.declared.has(body.index)) continue;
      if (!this.numbers.has(body.type) && counts.length < 4096) this.numbers.set(body.type, counts.push(0) - 1);
      const n = this.numbers.get(body.type) ?? 0;
      if (n > 0) this.of[body.index] = n * RANKS + ++counts[n];
    }
  }
}

/** The directory for copies that need no far memory */
export const TESTED = "tested";

/** What has not run yet is compiled in parts of about so many bytes. */
export function partOf(m: Module, body: Body): int {
  return (body.start - m.bodies[0].start) >>> 16;
}
