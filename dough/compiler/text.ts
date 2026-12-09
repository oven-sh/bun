"use dough";
import { atom, findStopByte, Latin1, withUnits } from "dough";

/** The numbers of the names that the parser knows. The reserved words come first, in the order of their tokens. */
export const enum W {
  Default = 7,
  Implements = 36,
  Interface,
  Let,
  Package,
  Private,
  Protected,
  Public,
  Static,
  Yield,
  Await,
  Arguments,
  Eval,
  /** From here on a name can be used everywhere. */
  Async,
  Of,
  Get,
  Set,
  As,
  From,
  Using,
  Accessor,
  Target,
  Meta,
  Defer,
  Source,
  Constructor,
  Prototype,
  Proto,
  Type,
  Declare,
  Abstract,
  Readonly,
  Override,
  Namespace,
  Module,
  Global,
  Satisfies,
  Keyof,
  Unique,
  Infer,
  Asserts,
  Is,
  Out,
  Require,
}

const KNOWN =
  "break case catch class const continue debugger default delete do else enum export extends false finally for function if import in " +
  "instanceof new null return super switch this throw true try typeof var void while with " +
  "implements interface let package private protected public static yield await arguments eval async of get set as from using accessor " +
  "target meta defer source constructor prototype __proto__ type declare abstract readonly override namespace module global satisfies " +
  "keyof unique infer asserts is out require";

export function mixed(hash: i32, c: int): i32 {
  return (Math.imul(hash, 31) + c) | 0;
}

/** The parts of a slot. */
const enum Slot {
  /** One more than the number. */
  Id,
  Hash,
  Length,
  /** Where it was last spelled out in the text, or -1. */
  Place,
  Size,
}

/** A number for each name in a text. */
export class Names {
  /** Those that it had when it first rested, but for the known ones */
  private own: Atom[] | null = null;
  private entered: int;
  /** `places`, when it started over */
  private spelled: Int32Array | null = null;

  constructor(
    public texts: Atom[],
    private slots: Int32Array,
  ) {
    this.entered = this.texts.length;
  }

  copy(): Names {
    return new Names(this.texts.slice(), this.slots.slice());
  }

  /** For a text in which no more summaries are made. From then on a parser may get another number for a name that has one. */
  rest(): void {
    this.own ??= this.texts.slice(KNOWN_NAMES);
    this.texts = [];
    this.slots = new Int32Array(0);
  }

  /** Likewise, for a long text, whose names would take long to get back. */
  startOver(): void {
    if (this.spelled !== null) return;
    this.spelled = this.places();
    this.slots = known.slots.slice();
    this.entered = KNOWN_NAMES;
  }

  wake(): void {
    if (this.slots.length > 0) return;
    this.texts = known.texts.concat(this.own!);
    this.slots = known.slots.slice();
    this.entered = KNOWN_NAMES;
  }

  private first(hash: i32): u32 {
    return (Math.imul(hash, 0x9e3779b1) >>> 5) & (this.slots.length - Slot.Size);
  }

  private after(i: u32): u32 {
    return (i + Slot.Size) & (this.slots.length - 1);
  }

  private enter(id: i32, hash: i32, length: i32, place: i32): void {
    let i = this.first(hash);
    while (this.slots[i] !== 0) i = this.after(i);
    this.slots[i + Slot.Id] = id;
    this.slots[i + Slot.Hash] = hash;
    this.slots[i + Slot.Length] = length;
    this.slots[i + Slot.Place] = place;
  }

  private add(text: string, hash: i32, place: i32): u32 {
    "use noinline";
    const count = this.texts.push(atom(text));
    if (++this.entered * 2 * Slot.Size > this.slots.length) {
      const old = this.slots.slice();
      this.slots = new Int32Array(old.length * (old.length < 65536 ? 4 : 2));
      for (let i = 0; i < old.length; i += Slot.Size)
        if (old[i] !== 0) this.enter(old[i], old[i + Slot.Hash], old[i + Slot.Length], old[i + Slot.Place]);
    }
    this.enter(count, hash, text.length, place);
    return count - 1;
  }

  /** The name that is spelled in ASCII from `from` to `to`. */
  at(text: Text, from: i32, to: i32, hash: i32): u32 {
    const flat = text.units.flat, bytes = flat.bytes;
    for (let i = this.first(hash); ; i = this.after(i)) {
      const id = this.slots[i];
      if (id === 0) return this.add(flat.text.slice(from, to), hash, from);
      if (this.slots[i + Slot.Hash] !== hash || this.slots[i + Slot.Length] !== to - from) continue;
      const place = this.slots[i + Slot.Place];
      let k = from;
      if (place >= 0) while (k < to && bytes[k] === bytes[place + k - from]) k++;
      if (place >= 0 ? k < to : !flat.text.startsWith(this.texts[id - 1], from)) continue;
      this.slots[i + Slot.Place] = from;
      return id - 1;
    }
  }

  /** By number: where each has been spelled out, or -1. */
  places(): Int32Array {
    this.wake();
    const all = new Int32Array(this.texts.length);
    all.fill(-1);
    if (this.spelled !== null) all.set(this.spelled);
    for (let i = 0; i < this.slots.length; i += Slot.Size) if (this.slots[i] !== 0) all[this.slots[i] - 1] = this.slots[i + Slot.Place];
    return all;
  }

  of(name: string): u32 {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = mixed(hash, name.charCodeAt(i));
    for (let i = this.first(hash); ; i = this.after(i)) {
      const id = this.slots[i];
      if (id === 0) return this.add(name, hash, -1);
      if (this.slots[i + Slot.Hash] === hash && this.texts[id - 1] === name) return id - 1;
    }
  }
}

const known = new Names([], new Int32Array(256 * Slot.Size));
for (const name of KNOWN.split(" ")) known.of(name);
export const KNOWN_NAMES = known.texts.length;

/** The parts of a summary. */
export const enum S {
  Start,
  End,
  Context,
  Flags,
  Arity,
  /** `Uses` */
  Uses,
  FirstFree,
  EndOfFree,
  Size,
}

/** What a function takes from the one around it, apart from variables. */
export const enum Uses {
  This = 1,
  Super = 2,
  NewTarget = 4,
  Eval = 8,
  Meta = 16,
}

export const enum Syntax {
  TypeScript = 1,
  Jsx = 2,
  Module = 4,
  /** Functions are checked, and only kept as summaries. */
  Lazy = 8,
  /** Of TypeScript, from before the standard had them. */
  OldDecorators = 16,
  /** What runtimes accept beyond the standard. */
  Relaxed = 32,
  /** `emitDecoratorMetadata` */
  Metadata = 64,
  /** `useDefineForClassFields` is off. */
  AssignsFields = 128,
  /** Functions are checked, and kept. */
  Whole = 256,
  /** A class with a field under a key like `"a" + "b"` defines its fields all the same. */
  LeavesKeys = 512,
}

/** How JSX becomes calls. */
export class JsxOptions {
  isClassic = false;
  isDevelopment = false;
  factory = "React.createElement";
  fragment = "React.Fragment";
  importSource = "react";
  /** A bit for each of `JSX_HELPERS`. */
  used: u8 = 0;
}

export const ZEROS = 4;

/** Or the end */
function next255(bytes: Uint8Array, from: int): int {
  let at = findStopByte(bytes, from, 255, 255, 1);
  while (at < bytes.length && bytes[at] === 0) at = findStopByte(bytes, at + 1, 255, 255, 1);
  return at;
}

/** The code units of a text */
export class Units {
  /** How many 255 there are before each 256 bytes, and before the place that has last been asked for. */
  private readonly counts: u32[] = [];
  private last: int = 0;
  private counted: int = 0;

  constructor(
    /** 255 for all that is above, and at least `ZEROS` zeros after the end */
    readonly flat: Latin1,
    readonly length: i32,
    /** What each 255 stands for. Empty if nothing is above. */
    readonly above: u16[],
  ) {
    for (let n = 0, at = -1; n < this.above.length; n++) {
      at = next255(flat.bytes, at + 1);
      while (this.counts.length <= at >> 8) this.counts.push(n >>> 0);
    }
  }

  static of(text: string): Units {
    const above: u16[] = [];
    const narrow = (units: Uint16Array, bytes: Uint8Array): void => {
      for (let i = 0; i < units.length; i++) if ((bytes[i] = Math.min(units[i], 255)) === 255) above.push(units[i]);
    };
    const flat = Latin1.of(text.length + ZEROS, bytes => withUnits(text, all => bytes.set(all), all => narrow(all, bytes)));
    return new Units(flat, text.length, above);
  }

  get isWide(): boolean {
    return this.above.length > 0;
  }

  /** To look for ASCII in */
  get plain(): string {
    return this.flat.text.slice(0, this.length);
  }

  /** There is a 255 at `i`. */
  private countBefore(i: int): int {
    const bytes = this.flat.bytes, isNear = i >= this.last && i - this.last < 256;
    let n = isNear ? this.counted : this.counts[i >> 8];
    for (let k = isNear ? this.last : i - (i & 255); k < i; k++) if (bytes[k] === 255) n++;
    this.last = i;
    return (this.counted = n);
  }

  at(i: int): u16 {
    const c = this.flat.bytes[i];
    return c < 255 || !this.isWide ? c : this.above[this.countBefore(i)];
  }

  codePointAt(i: int): Int<0, 0x10ffff> {
    const c = this.at(i), next = (c & 0xfc00) === 0xd800 ? this.at(i + 1) : 0;
    return (next & 0xfc00) === 0xdc00 ? 0x10000 + ((c & 1023) << 10) + (next & 1023) : c;
  }

  slice(from: int, to: int): string {
    const start = Math.max(from, 0), end = Math.min(to, this.length);
    if (start >= end) return "";
    const first = this.isWide ? next255(this.flat.bytes.subarray(start, end), 0) : end - start;
    return first === end - start ? this.flat.text.slice(start, end) : this.flat.widened(start, end, this.above, this.countBefore(start + first));
  }

  findLines(starts: u32[]): void {
    const bytes = this.flat.bytes;
    starts.push(0);
    for (let i = findStopByte(bytes, 0, 255, 255, 14); i < this.length; i = findStopByte(bytes, i + 1, 255, 255, 14)) {
      const c = this.at(i);
      if (c > 13 ? (c | 1) === 0x2029 : c === 10 || (c === 13 && bytes[i + 1] !== 10)) starts.push(i + 1);
    }
  }

  indexOf(what: string): int {
    const all = this.flat.text, like = Units.of(what).plain;
    let at = all.indexOf(like);
    while (at >= 0 && this.slice(at, at + what.length) !== what) at = all.indexOf(like, at + 1);
    return at;
  }
}

/** Summaries that have been made elsewhere, by a guess at what surrounds the functions */
export abstract class Offers {
  /** Whether there is a summary now of the function whose parameters start there. */
  abstract accept(start: i32, context: i32, flags: i32, ownName: i32): boolean;
}

/** A source, and what has been found out about it. */
export class Text {
  readonly units: Units;
  offers: Offers | null = null;
  /** For who makes offers: where no function is begun any more, and those that do not count their own name as free */
  stopsAt: i32 = 2147483647;
  readonly named: i32[] = [];
  readonly names: Names = known.copy();
  /** `S.Size` numbers for each function. */
  summaries: i32[] = [];
  readonly summaryAt = new Map<i32, i32>();
  /** The names that functions use and do not declare. */
  free: u32[] = [];
  jsx = new JsxOptions();
  /** It has been parsed once without an error. */
  isChecked = false;
  /** There are functions without a summary all the same. */
  isPartlyKnown = false;
  hasAwait = false;
  hasMeta = false;
  /** Like `"\08"`, which Bun's parser refuses */
  hasBrokenOctal = false;
  /** Decorators, namespaces, elements, or members of enums whose values take a closer look */
  hasWhatIsLowered = false;
  /** Bun's parser may refuse it. */
  isDoubtful = false;
  /** Where `//#` or `//@` starts a comment. Some are here more than once. */
  readonly directives: i32[] = [];
  hasTags = false;
  private isTrimmed = false;
  /** How many have been made for it. */
  nodes: int = 0;
  /** What is wrong with a regular expression. */
  checkPattern: (pattern: string, flags: string) => string | null = () => null;

  constructor(
    src: string | Units,
    readonly syntax: u16,
  ) {
    this.units = typeof src === "string" ? Units.of(src) : src;
  }

  get bytes(): View<Uint8Array> {
    "use inline";
    return this.units.flat.bytes;
  }

  /** No more summaries are made. */
  trim(): void {
    if (this.isTrimmed) return;
    this.isTrimmed = true;
    this.summaries = this.summaries.slice();
    this.free = this.free.slice();
  }

  get length(): i32 {
    return this.units.length;
  }

  get whole(): string {
    return this.units.slice(0, this.units.length);
  }
}
