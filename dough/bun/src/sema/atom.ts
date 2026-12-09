"use on demand";
"use among threads";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isAsciiDigit, isSame, isText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { floatIn } from "../../rust/rare.ts";
import { Absent } from "../../rust/system.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { Relaxed, addressOfElement, catchUp, ch, int, latin1, letters, load16, load32, load64, u64, wrapU64 } from "dough";
import { FormatDouble, GrowingSlots, Sharing, indexOfCharUsize, isLocalNumber, spreadHash } from "../ahead.ts";
import { u32FromF64, u32FromI32, u32MAXI128, u32MINI128 } from "../bun-core/util.ts";
import { atomEq, boxU8sHash, partsHashOne, u32Bitor, u32From, u32Gt, u32Hash, u32Lt, u32Shl, u64AndU32Hash } from "../common/answers.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { Cells } from "../model/sema/util/memory.ts";
import { LocalKey, LocalKey2 } from "../model/std/thread/local.ts";
import { text } from "./messages.ts";
import type { Session } from "./session.ts";
import type { OwnStore } from "./types.ts";
import { AppendVec } from "./util/memory.ts";
import { ElemCommonPrefix, ElemCommonSuffix, u32IDS, u32Id } from "../text-diff/index.ts";
import { keptInStrip } from "../../rust/shelves.ts";

export abstract class Intern {
  abstract intern(a: Bytes): u32;
  abstract find(a: Bytes): u32 | null;
  abstract bytes(a: u32): Bytes;
  abstract number(): u64;
  abstract forCurrentThread(): Intern;
  abstract ownTexts(): OwnTexts;
}

export abstract class InternForAll extends Intern {}

const ALL_TEXTS_TABLE: Lasting<Bytes[]> = [
  NOTHING,
  letters("default"),
  letters("export="),
  letters("return="),
  letters("declaration="),
  letters("this"),
  letters("undefined"),
  letters("implements"),
  letters("interface"),
  letters("let"),
  letters("package"),
  letters("private"),
  letters("protected"),
  letters("public"),
  letters("static"),
  letters("yield"),
  letters("await"),
  letters("eval"),
  letters("arguments"),
  letters("constructor"),
  letters("prototype"),
  letters("length"),
  letters("then"),
  letters("next"),
  letters("value"),
  letters("done"),
  letters("globalThis"),
  letters("require"),
  letters("module"),
  letters("exports"),
  letters("Array"),
  letters("ReadonlyArray"),
  letters("Object"),
  letters("Function"),
  letters("CallableFunction"),
  letters("NewableFunction"),
  letters("String"),
  letters("Number"),
  letters("Boolean"),
  letters("Symbol"),
  letters("BigInt"),
  letters("RegExp"),
  letters("Promise"),
  letters("PromiseLike"),
  letters("Iterable"),
  letters("Iterator"),
  letters("IterableIterator"),
  letters("IteratorObject"),
  letters("AsyncIterable"),
  letters("AsyncIterator"),
  letters("AsyncIterableIterator"),
  letters("SymbolConstructor"),
  letters("AsyncIteratorObject"),
  letters("Generator"),
  letters("AsyncGenerator"),
  letters("IArguments"),
  letters("TemplateStringsArray"),
  letters("ImportMeta"),
  letters("Error"),
  letters("Map"),
  letters("Set"),
  letters("Partial"),
  letters("Required"),
  letters("Readonly"),
  letters("Pick"),
  letters("Omit"),
  letters("Record"),
  letters("Exclude"),
  letters("Extract"),
  letters("NonNullable"),
  letters("ReturnType"),
  letters("Parameters"),
  letters("ConstructorParameters"),
  letters("InstanceType"),
  letters("Awaited"),
  letters("ThisType"),
  letters("NoInfer"),
  letters("Uppercase"),
  letters("Lowercase"),
  letters("Capitalize"),
  letters("Uncapitalize"),
  letters("isArray"),
  letters("iterator"),
  letters("asyncIterator"),
  letters("JSX"),
  letters("Element"),
  letters("IntrinsicElements"),
  letters("IntrinsicAttributes"),
  letters("IntrinsicClassAttributes"),
  letters("LibraryManagedAttributes"),
  letters("ElementAttributesProperty"),
  letters("ElementChildrenAttribute"),
  letters("ElementClass"),
  letters("ElementType"),
  letters("children"),
  letters("props"),
  letters("string"),
  letters("unknown"),
  letters("number"),
  letters("boolean"),
  letters("bigint"),
  letters("symbol"),
  letters("object"),
  letters("function"),
  letters("push"),
  letters("unshift"),
  letters("call"),
  letters("apply"),
  letters("bind"),
  letters("args"),
  letters("React"),
  letters("const"),
  letters("global"),
  letters("intrinsic"),
  letters("Disposable"),
  letters("freeze"),
  letters("key"),
  letters("ref"),
  letters("defineProperty"),
  letters("get"),
  letters("set"),
  letters("writable"),
  letters("function="),
  letters("object="),
  letters("computed="),
  letters("assignment="),
  letters("missing="),
  letters("constructor="),
  letters("call="),
  letters("new="),
  letters("index="),
  letters("type="),
  letters("any"),
  letters("never"),
  letters("void"),
  letters("WeakMap"),
  letters("WeakSet"),
  letters("Reflect"),
  letters("__esModule"),
  letters("async"),
  letters("AsyncDisposable"),
  letters("tslib"),
  letters("callee"),
  letters("caller"),
  letters("__proto__"),
  letters("__iterator__"),
  letters("hasOwnProperty"),
  letters("isPrototypeOf"),
  letters("propertyIsEnumerable"),
  letters("NaN"),
  letters("console"),
  letters("Infinity"),
  letters("window"),
  letters("self"),
  letters("Math"),
  letters("JSON"),
  letters("Atomics"),
  letters("Intl"),
  letters("Temporal"),
  letters("process"),
  letters("Buffer"),
  letters("parseInt"),
  letters("alert"),
  letters("confirm"),
  letters("prompt"),
  letters("setTimeout"),
  letters("setInterval"),
  letters("execScript"),
  letters("use strict"),
  letters("__dirname"),
  letters("__filename"),
  letters("feature"),
  letters("bun:bundle"),
  letters("resolve"),
  letters("meta"),
  letters("main"),
  letters("type"),
  letters("macro"),
  letters("with"),
  letters("parse"),
  letters("getBuiltinModule"),
  letters("join"),
  letters("path"),
  letters("node:path"),
  letters("embed"),
  letters("createRequire"),
  letters("node:module"),
  letters("url"),
  letters("node:url"),
  letters("fileURLToPath"),
  letters("URL"),
  letters("filename"),
  letters("dir"),
  letters("dirname"),
  letters("Module"),
  letters("node:process"),
  letters("mock"),
  letters("jest"),
  letters("vi"),
  letters("bun:test"),
  letters("setup"),
  letters("@jest/globals"),
  letters("vitest"),
  letters("doMock"),
  letters("importActual"),
  letters("importMock"),
  letters("requireActual"),
  letters("requireMock"),
  letters("createMockFromModule"),
  letters("unmock"),
  letters("doUnmock"),
  letters("dontMock"),
  letters("toMatchInlineSnapshot"),
  letters("toThrowErrorMatchingInlineSnapshot"),
  letters("pathToFileURL"),
  letters("href"),
  letters("search"),
  letters("hash"),
  letters("file:"),
  letters("file://"),
  letters("hoisted"),
  letters("contexts"),
  letters("instances"),
  letters("mockReturnThis"),
  letters("mockImplementation"),
  letters("mockImplementationOnce"),
  letters("withImplementation"),
  letters("enumerable"),
  letters("configurable"),
  letters("ShadowRealm"),
  letters("Worker"),
  letters("worker_threads"),
  letters("node:worker_threads"),
  letters("use asm"),
  letters("hot"),
  letters("charCodeAt"),
  letters("env"),
  letters("\xfe@iterator"),
  letters("\xfe@asyncIterator"),
  letters("\xfeglobal"),
  NOTHING,
];

const OWN_AT_FIRST: [u64, usize] = [0n, 0];

let ATOM_OWN_HERE: PerThread<Pinned<LocalKey<[u64, usize]>> | null> = null;

function OWN(): Pinned<LocalKey<[u64, usize]>> {
  return (ATOM_OWN_HERE ??= pinned(new LocalKey<[u64, usize]>(OWN_AT_FIRST)));
}

export class AtomInternerAsIntern extends InternForAll {
  constructor(readonly it: Pinned<Interner>) {
    super();
  }

  intern(a: Bytes): u32 {
    return this.it.internBytes(a);
  }

  find(a: Bytes): u32 | null {
    return this.it.find(a);
  }

  bytes(a: u32): Bytes {
    return this.it.bytesAtomAtom(a);
  }

  number(): u64 {
    return this.it.internNumber();
  }

  forCurrentThread(): Intern {
    return this.it.forCurrentThread();
  }

  ownTexts(): OwnTexts {
    return ownTexts<Pinned<Interner>>(this.it);
  }
}

export class InternerPerThreadAsIntern extends InternForAll {
  constructor(readonly it: Pinned<InternerPerThread>) {
    super();
  }

  intern(a: Bytes): u32 {
    return this.it.intern(a);
  }

  find(a: Bytes): u32 | null {
    return this.it.find(a);
  }

  bytes(a: u32): Bytes {
    return this.it.bytes(a);
  }

  number(): u64 {
    return this.it.internNumber();
  }

  forCurrentThread(): Intern {
    return this.it.forCurrentThread();
  }

  ownTexts(): OwnTexts {
    return ownTexts<Pinned<InternerPerThread>>(this.it);
  }
}

/**
 * Per-thread cache of recently seen names, with the text stored inline. A file repeats the same
 * few names, and a lookup in the shared table touches three distant memory locations.
 */
export class Recent implements Value {
  constructor(
    /** `Interner.number` */
    public internerNumber: u64,
    readonly entries: Inline<Pinned<Vec<RecentEntry>>>,
  ) {}

  become(this: Pinned<Recent>, other: Recent): void {
    this.internerNumber = other.internerNumber;
    this.entries.become(other.entries);
  }

  moved(): Recent {
    return new Recent(this.internerNumber, this.entries.moved());
  }

  /**
   * Doesn't belong to any interner, since interner numbers start at 1. The entries are allocated
   * on first use.
   */
  static EMPTY(): Pinned<Recent> {
    return new Recent(0n, new Vec<RecentEntry>());
  }
}

let RECENT_HERE: PerThread<Pinned<LocalKey2<Pinned<Recent>>> | null> = null;

export function RECENT(): Pinned<LocalKey2<Pinned<Recent>>> {
  return (RECENT_HERE ??= pinned(new LocalKey2<Pinned<Recent>>(RECENT_AT_FIRST().moved())));
}

/**
 * An interned name. Its number is its index in a list that every parser thread appends to, so it
 * differs from run to run. Never order anything by atom number. Whatever gets iterated is ordered
 * by declaration or by text.
 */
export type SemaAtom = u32;

const ALL_TEXTS: Lasting<Bytes[]> = ALL_TEXTS_TABLE;

/** Texts of the atoms with constant numbers (`known`, then `Atom.NONE`), indexed by number. */
export const KNOWN_TEXTS: Lasting<Bytes[]> = ALL_TEXTS;

/** No name. Its text is empty, but interning the empty text gives `known::empty`. */
export const ATOM_NONE: SemaAtom = (KNOWN_TEXTS.length - 1) >>> 0;

/**
 * True if it's one of the words binder.go checks an `Identifier` for:
 * `KindFirstFutureReservedWord` to `KindLastFutureReservedWord`, `await`
 * (`checkContextualIdentifier`), `eval`, `arguments` (`isEvalOrArgumentsIdentifier`).
 */
export function atomIsKeywordIdentifier(self: SemaAtom): boolean {
  "use inline";
  return (self - KNOWN_implements) >>> 0 <= KNOWN_arguments - KNOWN_implements;
}

export function atomIsNone(self: SemaAtom): boolean {
  return self === ATOM_NONE;
}

/** True if a task created it and hasn't published it yet. */
export function atomIsOwn(self: SemaAtom): boolean {
  return isLocalNumber(self);
}

export function atomIsSome(self: SemaAtom): boolean {
  return self !== ATOM_NONE;
}

/**
 * A single-file interner numbers the texts that aren't in its file from here up. A multi-file
 * interner never reaches this number.
 */
export const FIRST_ATOM_NOT_IN_FILE: u32 = 1 << 29;

function RECENT_AT_FIRST(): Pinned<Recent> {
  return Recent.EMPTY();
}

/**
 * Locations of one file's atom texts, so that code reading many atoms avoids a virtual call for
 * each.
 */
export class OwnTexts implements Value {
  constructor(
    readonly spans: Lasting<[u32, u32][]>,
    readonly source: Bytes,
  ) {}

  static default(): OwnTexts {
    return new OwnTexts([], NOTHING);
  }

  /** `spans` is indexed by atom. Each entry is the text's start in `source` and its length. */
  static new(spans: Lasting<[u32, u32][]>, source: Bytes): OwnTexts {
    "use inline";
    // A start with `NOT_IN_SOURCE` set has to be past the end of the source, so `inSource` misses.
    if (source.length <= OWN_TEXTS_NOT_IN_SOURCE) return new OwnTexts(spans, source);
    return OwnTexts.default();
  }

  /**
   * Returns the start and length of `atom`'s text, or `null` if the caller has to ask the
   * interner.
   */
  spanOf(atom: SemaAtom): [u32, u32] | null {
    return atom < this.spans.length ? this.spans[atom] : null;
  }

  /**
   * Returns `atom`'s text if it's in the source verbatim, or `null` if the caller has to ask the
   * interner.
   */
  inSource(atom: SemaAtom): Bytes | null {
    "use inline";
    const spanOf = this.spanOf(atom);
    if (spanOf === null) return null;
    const [start, len] = spanOf;
    const to = start + len;
    return start <= to && to <= this.source.length ? cut(this.source, start, to) : null;
  }
}

/** Set in a span's start if the text isn't in the source. */
const OWN_TEXTS_NOT_IN_SOURCE: u32 = 0x80000000;

/** `Intern.number` for an interner that isn't an `Interner`. */
export function nextInternerNumber(): u64 {
  return Relaxed.add(NEXT_NUMBER, 0, 1n);
}

/**
 * An atom's text. Nearly all texts are short and stored inline in the list. A separate allocation
 * for each would have to be freed one at a time, on a different thread than the one that allocated
 * it.
 */
export class Interner implements Value {
  constructor(
    public session: Pinned<Session>,
    /** The atoms numbered `first` and up. */
    readonly tables: Tables,
    /**
     * The atoms numbered under `first`. See `over`. Other programs may add to this table
     * concurrently.
     */
    readonly base: Tables,
    readonly first: u32,
    /**
     * Sequence number of `tables` among all tables ever created. Every `intern` call reads it. In
     * `Tables` it would be next to the length of `texts`, which every thread writes when it adds
     * an atom, and that would cause false sharing.
     */
    readonly number: u64,
  ) {}

  internBytes(this: Pinned<Interner>, text: Bytes): SemaAtom {
    return this.intern(text);
  }

  find(this: Pinned<Interner>, text: Bytes): SemaAtom | null {
    return this.lookup(text);
  }

  bytesAtomAtom(this: Pinned<Interner>, atom: SemaAtom): Bytes {
    return this.bytes(atom);
  }

  internNumber(this: Pinned<Interner>): u64 {
    return this.number;
  }

  forCurrentThread(this: Pinned<Interner>): Intern {
    return new AtomInternerAsIntern(this);
  }

  /** For a single program, or for code that has no program. */
  static newIn(session: Pinned<Session>): Pinned<Interner> {
    return Interner.withKnownAtoms(session, false);
  }

  /**
   * Shared by several programs, which may add names to it concurrently while they load. A
   * program isn't type-checked with it directly. The checker assumes that no other program adds
   * atoms (`Atoms.findPublished`, `TypeStore.link`), so each program layers its own interner
   * on top with `over`.
   */
  static inCommon(session: Pinned<Session>): Pinned<Interner> {
    return Interner.withKnownAtoms(session, true);
  }

  static withKnownAtoms(session: Pinned<Session>, isShared: boolean): Pinned<Interner> {
    const tables = Tables.new(isShared);
    const this_ = pinned(new Interner(session, tables, /* base */ tables, 0, nextInternerNumber()));
    for (let i = 0; i < TEXTS.length; i++) {
      const text = TEXTS[i];
      const atom = this_.intern(bytesNear(text));
      if (atom !== i) {
        const kind: Absent = new Absent();
        unreachable();
      }
    }
    const leftVal = this_.symbolName(letters("iterator"));
    const rightVal = sym_iterator;
    if (leftVal !== rightVal) {
      const kind = new Absent();
      unreachable();
    }
    const leftVal2 = this_.symbolName(letters("asyncIterator"));
    const rightVal2 = sym_async_iterator;
    if (leftVal2 !== rightVal2) {
      const kind = new Absent();
      unreachable();
    }
    const leftVal3 = this_.intern(letters("\xfeglobal"));
    const rightVal3 = global_augmentation;
    if (leftVal3 !== rightVal3) {
      const kind = new Absent();
      unreachable();
    }
    const tablesLeftVal = tables.texts.push(NOTHING);
    const rightVal4 = ATOM_NONE;
    if (tablesLeftVal !== rightVal4) {
      const kind = new Absent();
      unreachable();
    }
    // Not interned: a lookup of the empty text finds `known::empty`.
    return this_;
  }

  /**
   * Layers a private interner over `base`, which must be `inCommon`. It sees the atoms that
   * `base` has right now, with the same numbers, and numbers its own after them. No other
   * interner sees those.
   */
  static over(session: Pinned<Session>, base: Pinned<Interner>): Pinned<Interner> {
    if (!base.tables.isShared) unreachable();
    const tables = base.tables;
    const { slots, texts } = tables;
    // Texts are pushed under their shard's lock. With all shards locked, every text before
    // this length is complete.
    return new Interner(
      session,
      Tables.new(false),
      base.tables,
      slots.withAllLocked(() => texts.getLen()),
      nextInternerNumber(),
    );
  }

  intern(this: Pinned<Interner>, text: Bytes): SemaAtom {
    if (text.length > RECENT_MAX_PACKED_LEN) return this.internShared(hashOf(text), text);
    const [start, end] = packShort(text);
    const spread = spreadHash<[[u64, u64, u64], u32]>([start, end], u64AndU32Hash);
    const localkey = RECENT();
    const recent = localkey.value;
    // Nothing in this closure borrows `RECENT` again.
    if (recent.internerNumber !== this.number) {
      recent.internerNumber = this.number;
      if (recent.entries.length === 0) {
        recent.entries.reserve(1 << RECENT_BITS);
        recent.entries.resize(1 << RECENT_BITS, RECENT_EMPTY_ENTRY);
      } else {
        recent.entries.room.fill(RECENT_EMPTY_ENTRY, 0, recent.entries.length);
      }
    }
    const at = int(spread >> u64(64 - RECENT_BITS));
    const recentStart = recent.entries.room[at].start;
    if (recentStart[0] === start[0] && recentStart[1] === start[1] && recentStart[2] === start[2] && recent.entries.room[at].end === end) {
      return recent.entries.room[at].atom;
    }
    const atom = this.internShared(spread, text);
    recent.entries.room[at] = new RecentEntry(start, end, atom);
    return atom;
  }

  internShared(this: Pinned<Interner>, spread: u64, text: Bytes): SemaAtom {
    const atom = this.findInBase(spread, text);
    if (atom !== null) return atom;
    const tables = this.tables;
    const { slots, texts } = tables;
    const matches = (i: u32): boolean => {
      return isSame(texts.get((i - this.first) >>> 0), text);
    };
    const slotsAtom = slots.find(spread, matches);
    if (slotsAtom !== null) return slotsAtom;
    const add = (): u32 => {
      const index = texts.push(keptInStrip(text));
      this.tables.setClass(index, text);
      return (this.first + index) >>> 0;
    };
    return slots.findOrAdd(spread, matches, add);
  }

  /** Returns the stored class of `atom`'s text. */
  class(this: Pinned<Interner>, atom: SemaAtom): u32 {
    "use inline";
    if (atom >= this.first) {
      const own = atom - this.first;
      return this.tables.class(own);
    }
    return this.base.class(atom);
  }

  findInBase(this: Pinned<Interner>, spread: u64, text: Bytes): SemaAtom | null {
    "use inline";
    if (this.first === 0) return null;
    return this.findBelowFirst(spread, text);
  }

  findBelowFirst(this: Pinned<Interner>, spread: u64, text: Bytes): SemaAtom | null {
    "use noinline";
    const base = this.base;
    const { slots, texts } = base;
    const matches = (i: u32): boolean => {
      if (i >= this.first) return false;
      return isSame(texts.get(i), text);
    };
    return slots.find(spread, matches);
  }

  /** Returns `text`'s atom if it has been interned. */
  lookup(this: Pinned<Interner>, text: Bytes): SemaAtom | null {
    const spread = hashOf(text);
    const tables = this.tables;
    const { slots, texts } = tables;
    const matches = (i: u32): boolean => {
      return isSame(texts.get((i - this.first) >>> 0), text);
    };
    return this.findInBase(spread, text) ?? slots.find(spread, matches) ?? null;
  }

  bytes(this: Pinned<Interner>, atom: SemaAtom): Bytes {
    if (atom >= this.first) {
      const own = atom - this.first;
      return this.tables.texts.get(own);
    }
    return this.base.texts.get(atom);
  }

  /**
   * Returns the property name for `[Symbol.name]` (`getPropertyNameForKnownSymbolName`). Given
   * `name@id`, returns the name of the property keyed by a `unique symbol`
   * (`getESSymbolLikeTypeForNode`).
   */
  symbolName(this: Pinned<Interner>, name: Bytes): SemaAtom {
    "use inline";
    return this.intern(withSymbolNamePrefix(name).bytes());
  }
}

/**
 * Allocated on the regular heap, without a lifetime parameter. They're written through a shared
 * reference, so a lifetime in them would make `Interner<'s>` invariant in `'s`, and it has to be
 * covariant (`assert_covariant`). The session owns them (`Session.keep`), so they outlive every program
 * that refers to them.
 */
class Tables implements Value {
  constructor(
    readonly slots: GrowingSlots,
    readonly texts: Pinned<AppendVec<Bytes>>,
    /** Class of each text (`classOf`), packed at `class::BITS` bits per text. */
    readonly classes: Pinned<Cells<u32>>,
    /** `Interner.inCommon` */
    readonly isShared: boolean,
  ) {}

  static new(isShared: boolean): Tables {
    return new Tables(new GrowingSlots(), /* texts */ AppendVec.new<Bytes, 10>(10), /* classes */ Cells.new<u32>(), isShared);
  }

  /**
   * Stores the class of `text`, the text at `index` of `texts`. The thread that adds a text must call this before
   * any other thread can see the atom. Nearly all texts have class 0, which needs no write.
   */
  setClass(index: u32, text: Bytes): void {
    const class_ = atomClassOf(text);
    if (class_ !== 0) {
      const shifted = (class_ << ((index % PER_CELL) * BITS)) >>> 0;
      const index2 = Math.trunc(index / PER_CELL);
      Relaxed.or(this.classes.runOrNew(index2, 0).cells, index2 & 63, shifted);
    }
  }

  class(index: u32): u32 {
    // Another thread may have just allocated the cells for another text.
    const index2 = Math.trunc(index / PER_CELL);
    catchUp();
    const run = this.classes.run(index2);
    const classes = run !== null ? run.cells[index2 & 63] : 0;
    return (classes >>> ((index % PER_CELL) * BITS)) & ((1 << BITS) - 1);
  }
}

/** The name starts with `SYMBOL_NAME_PREFIX`. */
const IS_SYMBOL_NAME: u32 = 1;

/** The name starts with `PRIVATE_NAME_PREFIX`. */
const IS_PRIVATE_SYMBOL_NAME: u32 = 1 << 1;

/** The name starts with `#`. */
const STARTS_WITH_HASH: u32 = 1 << 2;

/** `isNumericLiteralName` */
const IS_NUMERIC: u32 = 1 << 3;

const BITS: u32 = 4;

const PER_CELL: u32 = 8;

/** Returns the `class` bits for `text`. */
function atomClassOf(text: Bytes): u32 {
  if (text.length >= 2 && text[0] === 254 && text[1] === ch("@")) return IS_SYMBOL_NAME;
  if (text.length >= 2 && text[0] === 254 && text[1] === ch("#")) return IS_PRIVATE_SYMBOL_NAME;
  if (text.length >= 1 && text[0] === ch("#")) return STARTS_WITH_HASH;
  if (isNumericLiteralName(text)) return IS_NUMERIC;
  return 0;
}

/** `isNumericLiteralName`: true if the name round-trips through a number and back to a string. */
function isNumericLiteralName(text: Bytes): boolean {
  // A number's string form starts with a digit or `-`, or is `Infinity` or `NaN`.
  if (text.length > 0 && text[0] >= ch("0") && text[0] <= ch("9")) {
    // An `f64` represents an integer this short exactly, so it prints as the same digits.
    if (text.length <= 15 && text.every(x => isAsciiDigit(x))) return text[0] !== ch("0") || text.length === 1;
  } else if (!(text.length > 0 && text[0] === ch("-"))) {
    if (text.length > 0 && text[0] === ch("I")) return isText(text, "Infinity");
    if (text.length > 0 && text[0] === ch("N")) return isText(text, "NaN");
    return false;
  }
  const x = isUtf8(text) ? floatIn(latin1(text)) : null;
  if (x === null) return false;
  const buffer = pinned(numberToString(x));
  return isSame(buffer.bytes(), text);
}

export const JSX: SemaAtom = 84;

export const KNOWN_Array: SemaAtom = 30;

export const AsyncDisposable: SemaAtom = 140;

export const AsyncGenerator: SemaAtom = 54;

export const AsyncIterable: SemaAtom = 48;

export const AsyncIterableIterator: SemaAtom = 50;

export const AsyncIterator: SemaAtom = 49;

export const AsyncIteratorObject: SemaAtom = 52;

export const Awaited: SemaAtom = 74;

export const KNOWN_BigInt: SemaAtom = 40;

export const KNOWN_Boolean: SemaAtom = 38;

export const CallableFunction: SemaAtom = 34;

export const Capitalize: SemaAtom = 79;

export const Disposable: SemaAtom = 114;

export const Element: SemaAtom = 85;

export const ElementAttributesProperty: SemaAtom = 90;

export const ElementChildrenAttribute: SemaAtom = 91;

export const ElementClass: SemaAtom = 92;

export const ElementType: SemaAtom = 93;

export const KNOWN_Error: SemaAtom = 58;

export const Extract: SemaAtom = 68;

export const KNOWN_Function: SemaAtom = 33;

export const KNOWN_Generator: SemaAtom = 53;

export const IArguments: SemaAtom = 55;

export const ImportMeta: SemaAtom = 57;

export const KNOWN_Infinity: SemaAtom = 151;

export const IntrinsicAttributes: SemaAtom = 87;

export const IntrinsicClassAttributes: SemaAtom = 88;

export const IntrinsicElements: SemaAtom = 86;

export const KNOWN_Iterable: SemaAtom = 44;

export const IterableIterator: SemaAtom = 46;

export const KNOWN_Iterator: SemaAtom = 45;

export const IteratorObject: SemaAtom = 47;

export const LibraryManagedAttributes: SemaAtom = 89;

export const Lowercase: SemaAtom = 78;

export const KNOWN_Map: SemaAtom = 59;

export const Module: SemaAtom = 194;

export const KNOWN_NaN: SemaAtom = 149;

export const NewableFunction: SemaAtom = 35;

export const NoInfer: SemaAtom = 76;

export const NonNullable: SemaAtom = 69;

export const KNOWN_Number: SemaAtom = 37;

export const KNOWN_Object: SemaAtom = 32;

export const Omit: SemaAtom = 65;

export const KNOWN_Promise: SemaAtom = 42;

export const PromiseLike: SemaAtom = 43;

export const React: SemaAtom = 110;

export const ReadonlyArray: SemaAtom = 31;

export const KNOWN_Record: SemaAtom = 66;

export const KNOWN_Reflect: SemaAtom = 137;

export const KNOWN_RegExp: SemaAtom = 41;

export const KNOWN_Set: SemaAtom = 60;

export const ShadowRealm: SemaAtom = 229;

export const KNOWN_String: SemaAtom = 36;

export const KNOWN_Symbol: SemaAtom = 39;

export const SymbolConstructor: SemaAtom = 51;

export const TemplateStringsArray: SemaAtom = 56;

export const ThisType: SemaAtom = 75;

export const URL: SemaAtom = 190;

export const Uncapitalize: SemaAtom = 80;

export const Uppercase: SemaAtom = 77;

export const KNOWN_WeakMap: SemaAtom = 135;

export const KNOWN_WeakSet: SemaAtom = 136;

export const Worker: SemaAtom = 230;

export const esModule: SemaAtom = 138;

export const __proto__: SemaAtom = 144;

export const anonymous_function: SemaAtom = 122;

export const KNOWN_any: SemaAtom = 132;

export const apply: SemaAtom = 107;

export const args: SemaAtom = 109;

export const KNOWN_arguments: SemaAtom = 18;

export const assignment_declaration: SemaAtom = 125;

export const async_: SemaAtom = 139;

export const KNOWN_await: SemaAtom = 16;

export const KNOWN_bigint: SemaAtom = 100;

export const bind: SemaAtom = 108;

export const KNOWN_boolean: SemaAtom = 99;

export const bun_bundle: SemaAtom = 172;

export const bun_test: SemaAtom = 199;

export const call: SemaAtom = 106;

export const call_signature: SemaAtom = 128;

export const callee: SemaAtom = 142;

export const caller: SemaAtom = 143;

export const charCodeAt: SemaAtom = 235;

export const children: SemaAtom = 94;

export const computed: SemaAtom = 124;

export const configurable: SemaAtom = 228;

export const KNOWN_const: SemaAtom = 111;

export const construct_signature: SemaAtom = 129;

export const constructor: SemaAtom = 19;

export const constructor_declaration: SemaAtom = 127;

export const contexts: SemaAtom = 221;

export const createMockFromModule: SemaAtom = 208;

export const createRequire: SemaAtom = 185;

export const KNOWN_default: SemaAtom = 1;

export const KNOWN_defineProperty: SemaAtom = 118;

export const dirname: SemaAtom = 169;

export const doMock: SemaAtom = 203;

export const doUnmock: SemaAtom = 210;

export const done: SemaAtom = 25;

export const dontMock: SemaAtom = 211;

export const embed: SemaAtom = 184;

export const empty: SemaAtom = 0;

export const enumerable: SemaAtom = 227;

export const env: SemaAtom = 236;

export const KNOWN_eval: SemaAtom = 17;

export const export_equals: SemaAtom = 2;

export const exports: SemaAtom = 29;

export const feature: SemaAtom = 171;

export const fileURLToPath: SemaAtom = 189;

export const file_scheme: SemaAtom = 218;

export const file_scheme_and_slashes: SemaAtom = 219;

export const filename: SemaAtom = 170;

export const freeze: SemaAtom = 115;

export const KNOWN_function: SemaAtom = 103;

export const KNOWN_get: SemaAtom = 119;

export const getBuiltinModule: SemaAtom = 180;

export const global: SemaAtom = 112;

export const globalThis: SemaAtom = 26;

export const hash: SemaAtom = 217;

export const hoisted: SemaAtom = 220;

export const hot: SemaAtom = 234;

export const href: SemaAtom = 215;

const KNOWN_implements: SemaAtom = 7;

export const importActual: SemaAtom = 204;

export const importMock: SemaAtom = 205;

export const index_signature: SemaAtom = 130;

export const instances: SemaAtom = 222;

export const jest: SemaAtom = 197;

export const jest_globals: SemaAtom = 201;

export const join: SemaAtom = 181;

export const key: SemaAtom = 116;

export const length: SemaAtom = 21;

export const let_: SemaAtom = 9;

export const macro: SemaAtom = 177;

export const main: SemaAtom = 175;

export const meta_dir: SemaAtom = 192;

export const meta_dirname: SemaAtom = 193;

export const meta_filename: SemaAtom = 191;

export const missing: SemaAtom = 126;

export const mock: SemaAtom = 196;

export const mockImplementation: SemaAtom = 224;

export const mockImplementationOnce: SemaAtom = 225;

export const mockReturnThis: SemaAtom = 223;

export const module: SemaAtom = 28;

export const KNOWN_never: SemaAtom = 133;

export const next: SemaAtom = 23;

export const node_module: SemaAtom = 186;

export const node_path: SemaAtom = 183;

export const node_process: SemaAtom = 195;

export const node_url: SemaAtom = 188;

export const node_worker_threads: SemaAtom = 232;

export const KNOWN_number: SemaAtom = 98;

export const KNOWN_object: SemaAtom = 102;

export const object_literal: SemaAtom = 123;

export const own_declaration: SemaAtom = 4;

export const parse: SemaAtom = 179;

export const path: SemaAtom = 182;

export const pathToFileURL: SemaAtom = 214;

export const KNOWN_process: SemaAtom = 159;

export const props: SemaAtom = 95;

export const prototype: SemaAtom = 20;

export const push: SemaAtom = 104;

export const require: SemaAtom = 27;

export const requireActual: SemaAtom = 206;

export const requireMock: SemaAtom = 207;

export const resolve: SemaAtom = 173;

export const search: SemaAtom = 216;

export const self_: SemaAtom = 153;

export const KNOWN_set: SemaAtom = 120;

export const setup: SemaAtom = 200;

export const KNOWN_string: SemaAtom = 96;

export const KNOWN_symbol: SemaAtom = 101;

export const KNOWN_then: SemaAtom = 22;

export const KNOWN_this: SemaAtom = 5;

export const toMatchInlineSnapshot: SemaAtom = 212;

export const toThrowErrorMatchingInlineSnapshot: SemaAtom = 213;

export const tslib: SemaAtom = 141;

export const KNOWN_type: SemaAtom = 176;

export const type_literal: SemaAtom = 131;

export const KNOWN_undefined: SemaAtom = 6;

export const KNOWN_unknown: SemaAtom = 97;

export const unmock: SemaAtom = 209;

export const unshift: SemaAtom = 105;

export const url: SemaAtom = 187;

export const use_asm: SemaAtom = 233;

export const use_strict: SemaAtom = 168;

export const KNOWN_value: SemaAtom = 24;

export const vi: SemaAtom = 198;

export const vitest: SemaAtom = 202;

export const KNOWN_void: SemaAtom = 134;

export const KNOWN_with: SemaAtom = 178;

export const withImplementation: SemaAtom = 226;

export const worker_threads: SemaAtom = 231;

export const writable: SemaAtom = 121;

export const KNOWN_yield: SemaAtom = 15;

const TEXTS: Lasting<string[]> = [
  "",
  "default",
  "export=",
  "return=",
  "declaration=",
  "this",
  "undefined",
  "implements",
  "interface",
  "let",
  "package",
  "private",
  "protected",
  "public",
  "static",
  "yield",
  "await",
  "eval",
  "arguments",
  "constructor",
  "prototype",
  "length",
  "then",
  "next",
  "value",
  "done",
  "globalThis",
  "require",
  "module",
  "exports",
  "Array",
  "ReadonlyArray",
  "Object",
  "Function",
  "CallableFunction",
  "NewableFunction",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "RegExp",
  "Promise",
  "PromiseLike",
  "Iterable",
  "Iterator",
  "IterableIterator",
  "IteratorObject",
  "AsyncIterable",
  "AsyncIterator",
  "AsyncIterableIterator",
  "SymbolConstructor",
  "AsyncIteratorObject",
  "Generator",
  "AsyncGenerator",
  "IArguments",
  "TemplateStringsArray",
  "ImportMeta",
  "Error",
  "Map",
  "Set",
  "Partial",
  "Required",
  "Readonly",
  "Pick",
  "Omit",
  "Record",
  "Exclude",
  "Extract",
  "NonNullable",
  "ReturnType",
  "Parameters",
  "ConstructorParameters",
  "InstanceType",
  "Awaited",
  "ThisType",
  "NoInfer",
  "Uppercase",
  "Lowercase",
  "Capitalize",
  "Uncapitalize",
  "isArray",
  "iterator",
  "asyncIterator",
  "JSX",
  "Element",
  "IntrinsicElements",
  "IntrinsicAttributes",
  "IntrinsicClassAttributes",
  "LibraryManagedAttributes",
  "ElementAttributesProperty",
  "ElementChildrenAttribute",
  "ElementClass",
  "ElementType",
  "children",
  "props",
  "string",
  "unknown",
  "number",
  "boolean",
  "bigint",
  "symbol",
  "object",
  "function",
  "push",
  "unshift",
  "call",
  "apply",
  "bind",
  "args",
  "React",
  "const",
  "global",
  "intrinsic",
  "Disposable",
  "freeze",
  "key",
  "ref",
  "defineProperty",
  "get",
  "set",
  "writable",
  "function=",
  "object=",
  "computed=",
  "assignment=",
  "missing=",
  "constructor=",
  "call=",
  "new=",
  "index=",
  "type=",
  "any",
  "never",
  "void",
  "WeakMap",
  "WeakSet",
  "Reflect",
  "__esModule",
  "async",
  "AsyncDisposable",
  "tslib",
  "callee",
  "caller",
  "__proto__",
  "__iterator__",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "NaN",
  "console",
  "Infinity",
  "window",
  "self",
  "Math",
  "JSON",
  "Atomics",
  "Intl",
  "Temporal",
  "process",
  "Buffer",
  "parseInt",
  "alert",
  "confirm",
  "prompt",
  "setTimeout",
  "setInterval",
  "execScript",
  "use strict",
  "__dirname",
  "__filename",
  "feature",
  "bun:bundle",
  "resolve",
  "meta",
  "main",
  "type",
  "macro",
  "with",
  "parse",
  "getBuiltinModule",
  "join",
  "path",
  "node:path",
  "embed",
  "createRequire",
  "node:module",
  "url",
  "node:url",
  "fileURLToPath",
  "URL",
  "filename",
  "dir",
  "dirname",
  "Module",
  "node:process",
  "mock",
  "jest",
  "vi",
  "bun:test",
  "setup",
  "@jest/globals",
  "vitest",
  "doMock",
  "importActual",
  "importMock",
  "requireActual",
  "requireMock",
  "createMockFromModule",
  "unmock",
  "doUnmock",
  "dontMock",
  "toMatchInlineSnapshot",
  "toThrowErrorMatchingInlineSnapshot",
  "pathToFileURL",
  "href",
  "search",
  "hash",
  "file:",
  "file://",
  "hoisted",
  "contexts",
  "instances",
  "mockReturnThis",
  "mockImplementation",
  "mockImplementationOnce",
  "withImplementation",
  "enumerable",
  "configurable",
  "ShadowRealm",
  "Worker",
  "worker_threads",
  "node:worker_threads",
  "use asm",
  "hot",
  "charCodeAt",
  "env",
];

/**
 * `[Symbol.iterator]` and `[Symbol.asyncIterator]` as property names. Interned right
 * after `TEXTS`, because a `str` cannot contain their first byte.
 */
export const sym_iterator: SemaAtom = 237;

export const sym_async_iterator: SemaAtom = 238;

/** `InternalSymbolNameGlobal` */
export const global_augmentation: SemaAtom = 239;

/**
 * Name prefix of a symbol-keyed property: `InternalSymbolNamePrefix` and `@`. Source text never
 * contains the byte 0xFE, so no name in the source collides with one.
 */
export const SYMBOL_NAME_PREFIX: Bytes = bytesOf("\xfe@");

/**
 * Name prefix of a property that a class declares as `#x` (`GetSymbolNameForPrivateIdentifier`):
 * `InternalSymbolNamePrefix` and `#`. The string key `"#x"` is a different name.
 */
export const PRIVATE_NAME_PREFIX: Bytes = bytesOf("\xfe#");

/** Name prefix of `require`, `module` and `exports` in a script, where they are names in the global scope. */
export const NAME_IN_GLOBAL_SCOPE: Bytes = bytesOf("\xff");

function withSymbolNamePrefix(name: Bytes): Buf {
  "use inline";
  const text = pinned(new Buf());
  text.add(SYMBOL_NAME_PREFIX);
  text.add(name);
  return text.moved();
}

/** `isReservedMemberName`: a name that the binder makes up, other than that of a symbol-keyed or a private property. */
export function isReservedMemberName(name: Bytes): boolean {
  "use inline";
  if (name.length >= 2 && name[0] === 254) {
    const next = name[1];
    if (!(next === 64 || next === 35)) return true;
  }
  return false;
}

/**
 * `SymbolName`: returns the `#x` of a private name, which is stored as `\xFE#x@<class>`. Returns
 * any other name unchanged.
 */
export function writtenName(name: Bytes): Bytes {
  "use inline";
  if (!(name.length >= 2 && name[0] === 254 && name[1] === ch("#"))) return name;
  const privateName = cut(name, 1);
  return cut(privateName, 0, indexOfCharUsize(privateName, ch("@")) ?? privateName.length);
}

class RecentEntry implements Value {
  constructor(
    /** See `packShort`. */
    readonly start: [u64, u64, u64],
    readonly end: u32,
    readonly atom: u32,
  ) {}
}

const RECENT_MAX_PACKED_LEN: usize = 27;

const RECENT_BITS: u32 = 11;

/** No text has this length. */
const RECENT_EMPTY_ENTRY: RecentEntry = new RecentEntry([0n, 0n, 0n], 0xffffffff, 0);

/** Up to eight bytes of `text`, starting at `from`, as an integer. Missing bytes are zero. */
export function word(text: Bytes, from: usize): u64 {
  if (from > text.length) return 0n;
  const rest = cut(text, from);
  const len = rest.length;
  if (len >= 8) return load64(rest, 0);
  if (len >= 4) {
    // The two reads overlap and agree on the shared bytes.
    const first = load32(rest, 0);
    const from2 = len - 4;
    const last = load32(rest, from2);
    return u64(first) | wrapU64(u64(last) << u64((len - 4) * 8));
  }
  if (len >= 2) {
    const first = load16(rest, 0);
    return u64(first) | wrapU64(u64(rest[len - 1]) << u64((len - 1) * 8));
  }
  if (len === 1) return u64(rest[0]);
  return 0n;
}

/**
 * Packs a text of at most `Recent.MAX_PACKED_LEN` bytes into integers: the bytes padded with zeros, with
 * the length in the last byte.
 */
function packShort(text: Bytes): [[u64, u64, u64], u32] {
  "use inline";
  return [[word(text, 0), word(text, 8), word(text, 16)], (int(word(text, 24) & 0xffffffffn) | (text.length << 24)) >>> 0];
}

/** The lookup key of a text. */
export function hashOf(text: Bytes): u64 {
  if (text.length > RECENT_MAX_PACKED_LEN) return spreadHash<Bytes>(text, boxU8sHash);
  return spreadHash<[[u64, u64, u64], u32]>(packShort(text), u64AndU32Hash);
}

/** Starts at 1. */
const NEXT_NUMBER: Lasting<u64[]> = only<u64>(1n);

/** Empty unless this is a single-file interner. */
function ownTexts<Self>(self: Self): OwnTexts {
  return OwnTexts.default();
}

/** Empty unless this is a single-file interner. */
export function ownTexts_NoInterner(): OwnTexts {
  return OwnTexts.default();
}

/**
 * One interner per thread, for work where atoms never cross threads. Only the thread that interns
 * a text writes or reads it.
 */
export class InternerPerThread implements Value {
  readonly threadsAt: Inline<Lasting<usize[]>, 1>;

  get threads(): usize {
    return this.threadsAt[0];
  }

  set threads(x: usize) {
    this.threadsAt[0] = x;
  }

  constructor(
    readonly all: Lasting<[Pinned<Session>, Lasting<(Pinned<Interner> | null)[]>][]>,
    /** No interner has this `Interner.number`. */
    readonly number: u64,
    /** How many threads have been assigned an interner. */
    threads: usize,
  ) {
    this.threadsAt = [threads];
  }

  /**
   * One interner per session, created when a thread first asks for it. `sessions` must not be
   * empty. If there are more threads than sessions, threads share interners.
   */
  static newIn(sessions: Lasting<Pinned<Session>[]>): InternerPerThread {
    const all: Pinned<Vec<[Pinned<Session>, Lasting<(Pinned<Interner> | null)[]>]>> = new Vec<
      [Pinned<Session>, Lasting<(Pinned<Interner> | null)[]>]
    >();
    all.reserve(sessions.length);
    for (const session of sessions) all.push([session, only(null)]);
    return new InternerPerThread(all.all(), nextInternerNumber(), 0);
  }

  /** The calling thread's interner. */
  own(this: Pinned<InternerPerThread>): Pinned<Interner> {
    "use inline";
    const localkey = OWN();
    const [ownerNumber, at] = localkey.value;
    const own = at < this.all.length ? this.all[at][1][0] : null;
    if (own !== null && ownerNumber === this.number) return own;
    return this.assign();
  }

  assign(this: Pinned<InternerPerThread>): Pinned<Interner> {
    "use cold";
    let threadIndex: usize = this.threadsAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.threadsAt, 0, threadIndex, threadIndex + 1);
      isDone = old === threadIndex;
      threadIndex = old;
    }
    const at = threadIndex % this.all.length;
    const localkey = OWN();
    localkey.value = [this.number, at];
    const item = this.all[at];
    const session = item[0];
    if (item[1][0] === null) {
      const turn = beginOnce(addressOfElement(item[1], 0));
      try {
        if (item[1][0] === null) {
          item[1][0] = null;
          item[1][0] = Interner.newIn(session);
        }
      } finally {
        endOnce(turn);
      }
    }
    return item[1][0]!;
  }

  intern(this: Pinned<InternerPerThread>, text: Bytes): SemaAtom {
    return this.own().intern(text);
  }

  find(this: Pinned<InternerPerThread>, text: Bytes): SemaAtom | null {
    return this.own().lookup(text);
  }

  bytes(this: Pinned<InternerPerThread>, atom: SemaAtom): Bytes {
    return this.own().bytes(atom);
  }

  internNumber(this: Pinned<InternerPerThread>): u64 {
    return this.own().number;
  }

  forCurrentThread(this: Pinned<InternerPerThread>): Intern {
    return new AtomInternerAsIntern(this.own());
  }
}

function asText(bytes: Bytes): Cow<string, string> {
  "use inline";
  if (bytes.length >= 1 && bytes[0] === 254) {
    const rest = cut(bytes, 1);
    return { kind: CowKind.Owned, value: `__${asUtf8(rest)}` };
  }
  return { kind: CowKind.Owned, value: text(bytes) };
}

export const enum SymbolNameKind {
  Symbol,
  Private,
}

/**
 * The published atoms and the task-local ones, which is everything a task can see.
 * `Checker.atoms` creates one.
 */
export class Atoms implements Value {
  constructor(
    readonly published: Pinned<Interner>,
    readonly own: Pinned<OwnStore>,
  ) {}

  static new(published: Pinned<Interner>, own: Pinned<OwnStore>): Atoms {
    return new Atoms(published, own);
  }

  findPublished(spread: u64, text: Bytes): SemaAtom | null {
    const { tables, first } = this.published;
    const matches = (i: u32): boolean => {
      return isSame(tables.texts.get((i - first) >>> 0), text);
    };
    // Other tasks may be adding atoms concurrently.
    return this.published.findInBase(spread, text) ?? tables.slots.find(spread, matches) ?? null;
  }

  intern(text: Bytes): SemaAtom {
    const spread = hashOf(text);
    const atom = this.findPublished(spread, text);
    if (atom !== null) return atom;
    if (atom === null && this.own.sharing === Sharing.Publishes) {
      this.own.countPublishedAtom();
      return this.published.internShared(spread, text);
    }
    return this.own.internAtom(spread, text);
  }

  /** Returns `text`'s atom if it's published or this task created it. */
  lookup(text: Bytes): SemaAtom | null {
    "use inline";
    const spread = hashOf(text);
    return this.findPublished(spread, text) ?? this.own.findAtom(spread, text);
  }

  ownBytes(atom: SemaAtom): Bytes {
    "use cold";
    return this.own.atomBytes(atom);
  }

  bytes(atom: SemaAtom): Bytes {
    "use inline";
    if (atomIsOwn(atom)) return this.ownBytes(atom);
    return this.published.bytes(atom);
  }

  /** See `Interner.symbolName`. */
  symbolName(name: Bytes): SemaAtom {
    "use inline";
    return this.intern(withSymbolNamePrefix(name).bytes());
  }

  /** Returns `classOf` for `atom`'s text. */
  class(atom: SemaAtom): u32 {
    "use inline";
    if (atomIsOwn(atom)) return this.ownClass(atom);
    return this.published.class(atom);
  }

  ownClass(atom: SemaAtom): u32 {
    "use cold";
    return atomClassOf(this.ownBytes(atom));
  }

  symbolNameKind(atom: SemaAtom): SymbolNameKind | null {
    "use inline";
    const class_ = this.class(atom);
    if ((class_ & IS_SYMBOL_NAME) !== 0) return SymbolNameKind.Symbol;
    if ((class_ & IS_PRIVATE_SYMBOL_NAME) !== 0) return SymbolNameKind.Private;
    return null;
  }

  /** `isLateBoundName` */
  isSymbolName(atom: SemaAtom): boolean {
    "use inline";
    return (this.class(atom) & IS_SYMBOL_NAME) !== 0;
  }

  /** `IsPrivateIdentifierSymbol`: true if the name starts with `PRIVATE_NAME_PREFIX`. */
  isPrivateSymbolName(atom: SemaAtom): boolean {
    "use inline";
    return (this.class(atom) & IS_PRIVATE_SYMBOL_NAME) !== 0;
  }

  /** True if the name starts with `PRIVATE_NAME_PREFIX` or `#`. */
  isPrivateName(atom: SemaAtom): boolean {
    "use inline";
    return (this.class(atom) & (IS_PRIVATE_SYMBOL_NAME | STARTS_WITH_HASH)) !== 0;
  }

  /** `isNumericLiteralName` */
  isNumericName(atom: SemaAtom): boolean {
    "use inline";
    return (this.class(atom) & IS_NUMERIC) !== 0;
  }

  /** `EscapeInternalSymbolName`: prints the 0xFE prefix byte as `__`. */
  text(atom: SemaAtom): Cow<string, string> {
    if (atomIsNone(atom)) return { kind: CowKind.Borrowed, value: "<none>" };
    return asText(this.bytes(atom));
  }
}

/** `String(n)`, which is a number's property name. */
export function numberToString(n: number): Buf {
  "use inline";
  return Buf.of(FormatDouble.dtoa(zeros(124), n));
}

export class ThrownAtomAtom implements Value {
  constructor(readonly error: u32) {}
}

export class OfU32 {
  static from2_2(self: u8): u32 {
    "use inline";
    return u32From(self);
  }

  static hashOne(self: SemaAtom): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }

  static IDS(): usize | null {
    "use inline";
    return u32IDS();
  }

  static id(self: u32): usize {
    "use inline";
    return u32Id(self);
  }

  static commonPrefix(a: Lasting<u32[]>, b: Lasting<u32[]>): usize {
    "use inline";
    return ElemCommonPrefix<u32>(a, b, atomEq);
  }

  static commonSuffix(a: Lasting<u32[]>, b: Lasting<u32[]>): usize {
    "use inline";
    return ElemCommonSuffix<u32>(a, b, atomEq);
  }

  static MIN_I128(): Wide {
    "use inline";
    return u32MINI128();
  }

  static MAX_I128(): Wide {
    "use inline";
    return u32MAXI128();
  }

  static fromI32(self: i32): u32 {
    "use inline";
    return u32FromI32(self);
  }

  static fromF64(self: number): u32 {
    "use inline";
    return u32FromF64(self);
  }

  static bitor(self: u32, other: u32): u32 {
    "use inline";
    return u32Bitor(self, other);
  }

  static shl(self: u32, other: u32): u32 {
    "use inline";
    return u32Shl(self, other);
  }

  static lt(self: u32, other: u32): boolean {
    "use inline";
    return u32Lt(self, other);
  }

  static gt(self: u32, other: u32): boolean {
    "use inline";
    return u32Gt(self, other);
  }
}
